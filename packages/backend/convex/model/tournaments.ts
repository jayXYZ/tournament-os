import { venuePatch, type VenueSelection } from "./venues";

import { recordFact } from "./outbox";
import {
  DEFAULT_CHECK_IN_MINUTES,
  type OnDemandHours,
} from "@paper-pairings/shared/event-start";
import type { TournamentFormat } from "@paper-pairings/shared/tournament-creation-utils";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
  currentUserOrNull,
  getActiveMembership,
  requireActiveMembership,
  requireCurrentUser,
} from "./access";
import { logAuditEvent } from "./auditLog";
import { DATABASE_IO_BATCH_SIZE, mapAsyncInBatches } from "./batching";
import { userError } from "./errors";
import { requireAllowedName } from "./nameChecks";
import {
  MAX_MATCHES_PER_PLAYER,
  MAX_ROUNDS,
  phasesInOrder,
  requireCurrentPhase,
  type TournamentPhaseInput,
  writePhases,
} from "./phases";
import { matchHasEnteredResult, recordMatchChange } from "./matchTally";
import { inviteCodeGrantsAccess } from "./invites";
import { enteredThroughLine, hasLineEntry } from "./lineEntries";
import { onDemandStart, requireSessionSize } from "./onDemand";
import { mintUniquePublicCode, parsePublicCode } from "./publicCodes";
import { validRegistrationClosing } from "./registrationState";
import { createSeries } from "./series";
import { MAX_TOURNAMENT_PLAYERS, registrationForUser } from "./registrations";

export type TournamentAccess = {
  tournament: Doc<"tournaments">;
  user: Doc<"users">;
  membership: Doc<"organizationMemberships">;
};

export async function requireOrganizerAccess(
  ctx: QueryCtx | MutationCtx,
  tournamentId: Id<"tournaments">,
  cleanup?: "reset" | "delete",
): Promise<TournamentAccess> {
  const tournament = await requireTournament(ctx, tournamentId);
  const { user, membership } = await requireActiveMembership(
    ctx,
    tournament.organizationId,
  );
  // Queries can still observe progress. Mutations have a scheduler and must
  // not accept changes that the next cleanup pass would silently erase.
  // Deletion can take over a reset or retry. Repeated resets join the same job.
  if ("scheduler" in ctx && tournament.pendingCleanup && cleanup !== "delete") {
    if (tournament.pendingCleanup === "delete") {
      throw userError("Tournament deletion is in progress");
    }
    if (cleanup !== "reset") {
      throw userError("Wait for the tournament reset to finish");
    }
  }
  return { tournament, user, membership };
}

export async function requireTournament(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
) {
  const tournament = await ctx.db.get("tournaments", tournamentId);
  if (!tournament) {
    throw new Error("Tournament not found");
  }
  return tournament;
}

export async function requireRound(
  ctx: QueryCtx,
  roundId: Id<"tournamentRounds">,
) {
  const round = await ctx.db.get("tournamentRounds", roundId);
  if (!round) {
    throw new Error("Round not found");
  }
  return round;
}

// The round a caller names alongside a tournament, verified to belong to
// it — a foreign round id must never be acted on under this tournament's
// authorization.
export async function requireRoundForTournament(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  roundId: Id<"tournamentRounds">,
) {
  const round = await requireRound(ctx, roundId);
  if (round.tournamentId !== tournament._id) {
    throw new Error("Round does not belong to this tournament");
  }
  return round;
}

export function isPairingsVisibleToPlayers(
  round: Pick<Doc<"tournamentRounds">, "pairingsPublishedAt">,
) {
  return round.pairingsPublishedAt !== undefined;
}

export async function requirePublishedCurrentRound(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
) {
  if (tournament.lifecycle !== "in_progress") {
    throw userError("Tournament is not in progress");
  }
  const phase = await requireCurrentPhase(ctx, tournament._id);
  if (!phase.phaseCurrentRound) {
    throw userError("No round is in progress");
  }
  const round = await requireRoundForTournament(
    ctx,
    tournament,
    phase.phaseCurrentRound,
  );
  if (
    round.roundStatus !== "in_progress" ||
    round.tournamentPhaseId !== phase._id
  ) {
    throw userError("No round is in progress");
  }
  if (!isPairingsVisibleToPlayers(round)) {
    throw userError("Pairings have not been published");
  }
  return round;
}

// A Ghost Match is a staff observation about this pairing. The only
// eligible result state is unreported, including when reopening the table.
export async function setTableEmpty(
  ctx: MutationCtx,
  { tournament, user }: TournamentAccess,
  match: Doc<"tournamentMatches">,
  args: {
    roundId: Id<"tournamentRounds">;
    expectedRevision: number;
    empty: boolean;
    note?: string;
  },
) {
  const round = await requirePublishedCurrentRound(ctx, tournament);
  if (
    round._id !== args.roundId ||
    match.tournamentRoundId !== round._id ||
    match.tournamentPhaseId !== round.tournamentPhaseId ||
    match.tournamentId !== tournament._id
  ) {
    throw userError("Select a table in the current round.");
  }
  if (
    match.matchStatus !== "upcoming" ||
    match.currentResultRevisionId !== undefined ||
    match.currentResultKind !== undefined ||
    match.tableNumber === undefined
  ) {
    throw userError(
      "Only a table awaiting a result can be marked empty or reopened.",
    );
  }
  const players = await matchPlayers(ctx, match._id);
  if (players.length !== 2 || players.some((player) => player.isBye)) {
    throw userError("A table must have two players.");
  }
  await tableRegistrations(ctx, match, players);
  const revision = match.tableStatusRevision ?? 0;
  if (revision !== args.expectedRevision || !!match.tableEmpty === args.empty) {
    throw userError(
      "The table status changed. Review the pairing and try again.",
    );
  }
  const tableEmpty = args.empty ? (true as const) : undefined;
  await recordMatchChange(ctx, match, { ...match, tableEmpty });
  await ctx.db.patch("tournamentMatches", match._id, {
    tableEmpty,
    tableStatusRevision: revision + 1,
    updatedAt: Date.now(),
  });
  await recordFact(ctx, tournament._id, {
    kind: args.empty ? "table_empty" : "table_reopened",
    matchId: match._id,
    roundId: round._id,
  });
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor: user,
    actorRole: "organizer",
    event: {
      type: "table_status_changed",
      matchId: match._id,
      roundId: round._id,
      roundNumber: round.roundNumber,
      tableNumber: match.tableNumber,
      empty: args.empty,
      note: args.note,
    },
  });
  return match._id;
}

// Only byes can outlive their round. Rewind deletes every other match
// in the same transaction. Extend this guard if more deletes are deferred.
async function liveMatch(ctx: QueryCtx, matchId: Id<"tournamentMatches">) {
  const match = await ctx.db.get("tournamentMatches", matchId);
  if (
    match?.currentResultKind === "bye" &&
    !(await ctx.db.get("tournamentRounds", match.tournamentRoundId))
  )
    return null;
  return match;
}

export async function requireMatch(
  ctx: QueryCtx,
  matchId: Id<"tournamentMatches">,
) {
  const match = await liveMatch(ctx, matchId);
  if (!match) {
    throw new Error("Match not found");
  }
  return match;
}

// Confirmed participants retain read access after drops and eliminations;
// cancelled, rejected, pending, and waitlisted entries do not.
export async function requireRegisteredPlayer(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
) {
  const tournament = await requireTournament(ctx, tournamentId);
  const user = await requireCurrentUser(ctx);
  const registration = await registrationForUser(ctx, tournamentId, user._id);
  if (!registration || registration.entryStatus !== "confirmed") {
    throw userError("Not registered for this tournament");
  }
  requireCompetition(tournament);
  return { tournament, user, registration };
}

export async function roundMatches(
  ctx: QueryCtx,
  roundId: Id<"tournamentRounds">,
) {
  return await ctx.db
    .query("tournamentMatches")
    .withIndex("by_tournamentRoundId_and_tableNumber", (q) =>
      q.eq("tournamentRoundId", roundId),
    )
    .take(MAX_TOURNAMENT_PLAYERS);
}

export async function matchPlayers(
  ctx: QueryCtx,
  matchId: Id<"tournamentMatches">,
) {
  return await ctx.db
    .query("tournamentMatchPlayers")
    .withIndex("by_tournamentMatchId_and_playerId", (q) =>
      q.eq("tournamentMatchId", matchId),
    )
    // Read one extra seat to detect malformed pairings.
    .take(3);
}

export function isTwoPlayerTable(
  match: Doc<"tournamentMatches">,
  players: Doc<"tournamentMatchPlayers">[],
) {
  return (
    players.length === 2 &&
    players[0].playerId !== players[1].playerId &&
    match.tableNumber !== undefined &&
    players.every(
      (p, i) => !p.isBye && p.opponentPlayerId === players[1 - i].playerId,
    )
  );
}

// Shared by result awards and empty-table observations. Late-entry losses
// never occupy a table, even if a stale or malformed seat points at one.
export async function tableRegistrations(
  ctx: QueryCtx,
  match: Doc<"tournamentMatches">,
  players: Doc<"tournamentMatchPlayers">[],
) {
  if (!isTwoPlayerTable(match, players)) {
    throw userError("Select a table with two distinct players.");
  }
  return Promise.all(
    players.map(async (p) => {
      const registration = await ctx.db.get(
        "tournamentRegistrations",
        p.playerId,
      );
      if (
        !registration ||
        registration.tournamentId !== match.tournamentId ||
        registration.entryStatus !== "confirmed" ||
        registration.lateEntry?.roundIds.includes(match.tournamentRoundId)
      ) {
        throw userError("The players do not belong to this pairing.");
      }
      return registration;
    }),
  );
}

// The player's pairing in the given round, if any — a registration plays at
// most one match per round. Shared by the Player View and the drop-concession
// rule so both find the same match.
export async function playerMatchInRound(
  ctx: QueryCtx,
  registrationId: Id<"tournamentRegistrations">,
  roundId: Id<"tournamentRounds">,
) {
  const myRow = await seatInRound(ctx, registrationId, roundId);
  if (!myRow) return null;
  const match = await liveMatch(ctx, myRow.tournamentMatchId);
  return match?.tournamentRoundId === roundId ? { match, myRow } : null;
}

function seatInRound(
  ctx: QueryCtx,
  playerId: Id<"tournamentRegistrations">,
  roundId: Id<"tournamentRounds">,
) {
  return ctx.db
    .query("tournamentMatchPlayers")
    .withIndex("by_playerId_and_tournamentRoundId", (q) =>
      q.eq("playerId", playerId).eq("tournamentRoundId", roundId),
    )
    .unique();
}

// Seats waiting for cleanup can fill the history range. On overflow
// seek only surviving rounds.
async function candidateSeats(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
  playerId: Id<"tournamentRegistrations">,
) {
  const rows = await ctx.db
    .query("tournamentMatchPlayers")
    .withIndex("by_playerId_and_tournamentRoundId", (q) =>
      q.eq("playerId", playerId),
    )
    .take(MAX_MATCHES_PER_PLAYER + 1);
  if (rows.length <= MAX_MATCHES_PER_PLAYER) return rows;
  const live: typeof rows = [];
  for (const phase of await phasesInOrder(ctx, tournamentId)) {
    const rounds = await ctx.db
      .query("tournamentRounds")
      .withIndex("by_tournamentPhaseId_and_roundNumber", (q) =>
        q.eq("tournamentPhaseId", phase._id),
      )
      .take(MAX_ROUNDS);
    for (const round of rounds) {
      const seat = await seatInRound(ctx, playerId, round._id);
      if (seat) live.push(seat);
    }
  }
  return live;
}

// Resolve seats against their parent here so every history consumer sees
// the removal immediately, even when all cleanup jobs are still pending.
export async function playerSeatHistory(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
  playerId: Id<"tournamentRegistrations">,
) {
  const seats = await candidateSeats(ctx, tournamentId, playerId);
  const rows = await Promise.all(
    seats.map(async (playerRow) => {
      const match = await liveMatch(ctx, playerRow.tournamentMatchId);
      if (
        match?.tournamentId !== tournamentId ||
        match.tournamentRoundId !== playerRow.tournamentRoundId
      )
        return null;
      return { playerRow, match };
    }),
  );
  return rows.filter((row) => row !== null);
}

export async function roundMatchesWithPlayers(
  ctx: QueryCtx,
  roundId: Id<"tournamentRounds">,
) {
  // One range for the whole round. Keep the same player-id order within
  // each table as matchPlayers. Never silently truncate a malformed field.
  const matches = await roundMatches(ctx, roundId);
  const rows = await ctx.db
    .query("tournamentMatchPlayers")
    .withIndex("by_tournamentRoundId_and_tournamentMatchId_and_playerId", (q) =>
      q.eq("tournamentRoundId", roundId),
    )
    .take(MAX_TOURNAMENT_PLAYERS + 1);
  if (rows.length > MAX_TOURNAMENT_PLAYERS)
    throw new Error("Too many players in round");
  const byMatch = new Map<Id<"tournamentMatches">, typeof rows>();
  for (const row of rows) {
    const group = byMatch.get(row.tournamentMatchId);
    if (group) group.push(row);
    else byMatch.set(row.tournamentMatchId, [row]);
  }
  return matches.map((match) => ({
    match,
    players: byMatch.get(match._id) ?? [],
  }));
}

// One slice of the round in the same order, or all of it
// (tournamentMatches.slice).
export async function matchesWithPlayers(
  ctx: QueryCtx,
  roundId: Id<"tournamentRounds">,
  slice?: number,
) {
  if (slice === undefined) return await roundMatchesWithPlayers(ctx, roundId);
  const matches = await ctx.db
    .query("tournamentMatches")
    .withIndex("by_tournamentRoundId_and_slice_and_tableNumber", (q) =>
      q.eq("tournamentRoundId", roundId).eq("slice", slice),
    )
    .take(MAX_TOURNAMENT_PLAYERS);
  return await mapAsyncInBatches(
    matches,
    DATABASE_IO_BATCH_SIZE,
    async (match) => ({ match, players: await matchPlayers(ctx, match._id) }),
  );
}

export const PAIRINGS_REWIND_RECORDED_RESULT_REASON =
  "Pairings cannot be unpublished after a match result has been recorded";

// Whether any result in the round makes it "touched" for the rewind guard.
export function roundHasRecordedResult(
  matchesWithPlayers: readonly {
    match: Pick<Doc<"tournamentMatches">, "matchStatus" | "currentResultKind">;
  }[],
) {
  return matchesWithPlayers.some(({ match }) => matchHasEnteredResult(match));
}

// Common display fields only. Never spread a tournament document into a
// player response: its seed drives ranking.
export function tournamentSummary(tournament: Doc<"tournaments">) {
  return {
    _id: tournament._id,
    name: tournament.name,
    publicCode: tournament.publicCode,
    format: tournament.format,
    lifecycle: tournament.lifecycle,
    registration: tournament.registration,
    registrationOpensAt: tournament.registrationOpensAt,
    startDate: tournament.startDate,
    onDemand: tournament.onDemand,
    timeZone: tournament.timeZone,
    venue: tournament.venue,
    playerCapacity: tournament.playerCapacity,
    isTestEvent: tournament.isTestEvent,
  };
}

export async function createTournament(
  ctx: MutationCtx,
  args: VenueSelection & {
    organizationId: Id<"organizations">;
    name: string;
    // One or the other: a set start, or the hours an on-demand event takes
    // players and can start in.
    startDate?: number;
    onDemand?: OnDemandHours;
    // On demand, keep creating sessions until the last start.
    repeats?: boolean;
    registrationClosesAt?: number;
    playerCapacity: number;
    format: TournamentFormat;
    isTestEvent: boolean;
    decklistRequired: boolean;
    enforceDecklistLegality?: boolean;
    phases: TournamentPhaseInput[];
    visibility?: Doc<"tournaments">["visibility"];
    seed?: number;
  },
) {
  const { user } = await requireActiveMembership(ctx, args.organizationId);
  const now = Date.now();
  // First, so the event's code is checked against its series' code too.
  const seriesId = args.onDemand
    ? await createSeries(ctx, {
        organizationId: args.organizationId,
        createdBy: user._id,
        repeats: args.repeats ?? false,
      })
    : undefined;
  const publicCode = await mintUniquePublicCode(ctx, "tournaments");
  const venue = await venuePatch(ctx, args.organizationId, args);
  if ((args.startDate === undefined) === (args.onDemand === undefined))
    throw userError("Choose either a start time or on-demand hours.");
  if (args.onDemand) requireSessionSize(args.playerCapacity);
  const tournamentId = await ctx.db.insert("tournaments", {
    name: cleanListingName(args.name, "Tournament name"),
    publicCode,
    ...venue,
    organizationId: args.organizationId,
    createdBy: user._id,
    visibility: args.visibility ?? "public",
    lifecycle: "setup",
    registration: "closed",
    ...(args.onDemand
      ? {
          ...onDemandStart(args.onDemand, venue.timeZone),
          seriesId,
          // A test event's players can't check themselves in.
          checkInEnabled: !args.isTestEvent,
          checkInMinutes: DEFAULT_CHECK_IN_MINUTES,
        }
      : { startDate: validStartDate(args.startDate!) }),
    registrationClosesAt: validRegistrationClosing(args),
    playerCapacity: validCapacity(args.playerCapacity),
    format: args.format,
    isTestEvent: args.isTestEvent,
    // Nobody may be at the desk when an on-demand session fills, so its
    // pairings go straight to players unless the organizer turns this off.
    autoPublishPairings: args.onDemand !== undefined,
    decklistRequired: args.decklistRequired,
    enforceDecklistLegality: args.enforceDecklistLegality ?? true,
    registrationRequiresApproval: false,
    seed: args.seed ?? Math.floor(Math.random() * 0x7fffffff),
    updatedAt: now,
  });
  if (seriesId)
    await ctx.db.patch("eventSeries", seriesId, { lineId: tournamentId });

  if (args.enforceDecklistLegality === false) {
    await logAuditEvent(ctx, {
      tournamentId,
      actor: user,
      actorRole: "organizer",
      event: {
        type: "decklist_policy_changed",
        enforced: false,
        format: args.format,
      },
    });
  }
  if (args.format === "registration only")
    return { tournamentId, phaseIds: [] };
  const phaseIds = await writePhases(ctx, tournamentId, args.phases, now);
  return { tournamentId, phaseIds };
}

export function requireCompetition(tournament: Doc<"tournaments">) {
  if (tournament.format === "registration only")
    throw userError("This event is for registration only.");
}

export function requireSetupEditable(tournament: Doc<"tournaments">) {
  if (tournament.lifecycle !== "setup") {
    throw userError("Tournament setup is locked after publication");
  }
}

export function requirePreStartEditable(tournament: Doc<"tournaments">) {
  if (tournament.lifecycle !== "setup" && tournament.lifecycle !== "upcoming") {
    throw userError("Tournament setup is locked after play begins");
  }
}

// An event is publicly viewable (by public code) once it has been
// published, unless the organizer has made it private. Unlisted events pass:
// they are link-only but still viewable by anyone who has the code.
// Structural over tournaments and conventions — both share the
// visibility/lifecycle gate.
export function isPubliclyViewable(event: {
  visibility: Doc<"tournaments">["visibility"];
  lifecycle: Doc<"tournaments">["lifecycle"] | Doc<"conventions">["lifecycle"];
  suspended?: true;
}) {
  return (
    !event.suspended &&
    event.visibility !== "private" &&
    event.lifecycle !== "setup"
  );
}

// The hard-delete gate. A deleted event takes its history with it — every
// player's registration, results, and standings disappear from their own
// record too (docs/audit-policy.md) — so only events with no history to
// lose may be deleted: a test event (synthetic throughout), or an
// unpublished event nobody has entered. Everything else is cancelled, never
// deleted. Registration rows are checked rather than inferred from
// lifecycle so the guard holds even if a future seam enrols a player before
// publication.
export async function requireTournamentDeletable(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
) {
  if (tournament.isTestEvent) {
    return;
  }
  if (tournament.lifecycle !== "setup") {
    throw userError(
      tournament.lifecycle === "completed" ||
        tournament.lifecycle === "cancelled"
        ? "This tournament has ended and its history is kept for its players, so it cannot be deleted"
        : "A published tournament cannot be deleted — cancel it instead, which keeps its history for its players",
    );
  }
  const enrolled = await ctx.db
    .query("tournamentRegistrations")
    .withIndex("by_tournamentId_and_tournamentStartDate", (q) =>
      q.eq("tournamentId", tournament._id),
    )
    .first();
  if (enrolled) {
    throw userError(
      "A tournament with enrolled players cannot be deleted — cancel it instead, which keeps its history for its players",
    );
  }
}

// The tournament a raw public-code string resolves to, or null for a
// malformed or unknown code. The event page (getPublicTournament), the join
// URL (resolveJoinCode), and the admin routes (getManagedTournament) all open
// an event from its code this way.
export async function tournamentByPublicCode(
  ctx: QueryCtx,
  rawPublicCode: string,
) {
  const publicCode = parsePublicCode(rawPublicCode);
  if (publicCode === null) {
    return null;
  }
  return await ctx.db
    .query("tournaments")
    .withIndex("by_publicCode", (q) => q.eq("publicCode", publicCode))
    .unique();
}

// Whether the caller may open a tournament's public page. Setup events stay
// hidden from everyone except the organizing team, even if test data or an
// organizer-created row already registered a player. After publication,
// going private only removes public access: registered players must still
// resolve the code or a live visibility change would lock them out of
// pairings and result reporting — and the event's invite code opens the page
// too (never a setup event; inviteCodeGrantsAccess excludes that lifecycle),
// so an invited player can read what they are joining before they register.
// getPublicTournament and resolveJoinCode share this rule, so the join URL
// says no more about which events exist than the event page does.
//
// `viewer` is the signed-in user the rule read on the way, so a caller that
// needs the viewer anyway (the page's badge lookups) does not read the user
// row twice. It is null when the rule admitted the caller without consulting
// it (a public event, the invite code) as well as when nobody is signed in;
// a caller that needs the viewer then resolves it itself, which costs a
// signed-out caller nothing.
export async function tournamentViewAccess(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  inviteCode: string | undefined,
): Promise<{
  allowed: boolean;
  viewer: Doc<"users"> | null;
  confirmed?: boolean;
  invited?: boolean;
}> {
  // Private events normally admit invite holders and registered players.
  // A deletion hides the event even while those rows await their batch.
  if (tournament.pendingCleanup === "delete") {
    return { allowed: false, viewer: null };
  }
  if (isPubliclyViewable(tournament)) {
    return { allowed: true, viewer: null };
  }
  if (await inviteCodeGrantsAccess(ctx, tournament, inviteCode)) {
    return { allowed: true, viewer: null, invited: true };
  }
  const viewer = await currentUserOrNull(ctx);
  if (!viewer) {
    return { allowed: false, viewer: null };
  }
  // A suspended organization's members see only what they entered.
  if (
    !tournament.suspended &&
    (await getActiveMembership(ctx, tournament.organizationId, viewer._id))
  ) {
    return { allowed: true, viewer };
  }
  if (tournament.lifecycle === "setup") {
    return { allowed: false, viewer };
  }
  // Any registration row resolves the code, not only a confirmed one.
  // Cancelling now leaves a "cancelled" row behind instead of deleting it, so
  // gating on "confirmed" would swap the page a player is standing on for
  // "Tournament not found" the moment they cancel — and registerSelf accepts
  // that same row as the invitation back in, which they could never act on
  // from a page they can no longer open.
  // Reuse this lookup for any registered-only publication checks.
  const registration = await registrationForUser(
    ctx,
    tournament._id,
    viewer._id,
  );
  // Their earlier entry stands in for the invite, so they can join again.
  const invited =
    registration === null &&
    (await enteredThroughLine(ctx, tournament, viewer._id));
  return {
    allowed:
      registration !== null ||
      invited ||
      (await hasLineEntry(ctx, tournament, viewer._id)),
    confirmed: registration?.entryStatus === "confirmed",
    invited,
    viewer,
  };
}

// tournamentViewAccess's verdict alone, for the callers that need nothing
// else of the viewer.
export async function canViewTournament(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  inviteCode: string | undefined,
) {
  return (await tournamentViewAccess(ctx, tournament, inviteCode)).allowed;
}

export function requireTestTournament(tournament: Doc<"tournaments">) {
  if (tournament.isTestEvent !== true) {
    throw new Error("Tournament is not a test event");
  }
}

// Well below the 1MB document limit, but far more than any reasonable event
// write-up; the editor enforces the same cap client-side.
export const MAX_DETAILS_MARKDOWN_LENGTH = 20_000;

// Returns the markdown to store, or undefined when the (trimmed) text is
// empty so callers clear the field instead of storing an empty string.
export function validDetailsMarkdown(value: string) {
  if (value.length > MAX_DETAILS_MARKDOWN_LENGTH) {
    throw userError(
      `Event details must be at most ${MAX_DETAILS_MARKDOWN_LENGTH} characters`,
    );
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

// The event and organization documents joined after pagination are
// outside the index read budget. Keep their names (and derived slugs)
// small alongside the existing 20,000-character details limit.
export const MAX_LISTING_NAME_LENGTH = 200;
export function cleanListingName(value: string, label: string) {
  const name = cleanName(value, label);
  if (name.length > MAX_LISTING_NAME_LENGTH) {
    throw userError(
      `${label} must be at most ${MAX_LISTING_NAME_LENGTH} characters`,
    );
  }
  return name;
}

export function cleanName(value: string, label: string) {
  const trimmed = value.trim();
  if (trimmed.length < 2) {
    throw userError(`${label} must be at least 2 characters`);
  }
  requireAllowedName(trimmed, label);
  return trimmed;
}

// Convex's v.number() validator accepts every IEEE-754 double, including NaN
// and the infinities (see model/pagination.ts for the same hole on page
// sizes). startDate is denormalized onto every registration and drives an
// index-ordered pagination cursor (by_userId_and_entryStatus_and_
// tournamentStartDate), so a non-finite value must never reach the tournament
// document or the fan-out that copies it there.
export function validStartDate(value: number) {
  if (!Number.isFinite(new Date(value).getTime())) {
    throw userError("Tournament start date must be a valid date");
  }
  return value;
}

export function validCapacity(value: number) {
  const capacity = Math.trunc(value);
  // Number.isInteger(NaN) and Number.isInteger(±Infinity) are both false, so
  // this also rejects non-finite input that a bare range check would not:
  // Math.trunc(NaN) is NaN, and every comparison against NaN is false, so
  // `NaN < 2 || NaN > MAX_TOURNAMENT_PLAYERS` would otherwise silently pass.
  if (
    !Number.isInteger(capacity) ||
    capacity < 2 ||
    capacity > MAX_TOURNAMENT_PLAYERS
  ) {
    throw userError(
      `Player capacity must be between 2 and ${MAX_TOURNAMENT_PLAYERS}`,
    );
  }
  return capacity;
}
