// Scaffolding shared by the *.convex.spec.ts suites. convex-test and the
// schema are imported as types only, so this module stays inert if the Convex
// CLI ever bundles it alongside the deployed functions.
import type { TestConvex } from "convex-test";
import moment from "moment-timezone";
import type { FunctionArgs } from "convex/server";

import { orderAt } from "@paper-pairings/shared/cancel-outcome";
import { requiredGameWins } from "@paper-pairings/shared/match-structure";
import { isEmailShaped } from "@paper-pairings/shared/player-name";
import { markOwnRow } from "@paper-pairings/shared/standings";

import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { registrationForOrder } from "./model/paidEvents";
import { tournamentClock, type TournamentClock } from "./model/clock";
import { detailsMarkdown } from "./model/eventDetails";
import { mintUserPublicCode, PUBLIC_CODE_LENGTH } from "./model/publicCodes";
import { deleteSeats, resizeSeats, seatsTaken } from "./model/seats";
import { standingsHistory, standingsInRankOrder } from "./model/standings";
import { changeWaitlist, waitlistState } from "./model/waitlistState";
import type schema from "./schema";

// Resolves to whatever `call` rejected with, so a refused mutation runs once
// and the same rejection can be checked for both its class (UserError or a
// plain Error — see model/errors.ts) and its payload. Fails the test if the
// call resolves instead.
export async function rejection(call: Promise<unknown>): Promise<unknown> {
  return await call.then(
    () => {
      throw new Error("Expected the call to reject");
    },
    (error: unknown) => error,
  );
}

// A tournament with the counts, waitlist, clock and details stored beside it.
export async function tournamentState(ctx: QueryCtx, id: Id<"tournaments">) {
  const tournament = await ctx.db.get("tournaments", id);
  return (
    tournament && {
      ...(await waitlistState(ctx, tournament)),
      ...(await tournamentClock(ctx, id)),
      ...tournament,
      confirmedRegistrationCount: await seatsTaken(ctx, id),
      detailsMarkdown: await detailsMarkdown(ctx, id),
    }
  );
}

type TournamentPatch = Partial<
  Omit<Doc<"tournaments">, "_id" | "_creationTime">
> &
  Partial<Parameters<Parameters<typeof changeWaitlist>[2]>[0]> &
  Partial<TournamentClock> & { confirmedRegistrationCount?: number };

// For rawSeed: patches the tournament and whatever is stored beside it.
export async function patchTournament(
  ctx: MutationCtx,
  id: Id<"tournaments">,
  patch: TournamentPatch,
) {
  const {
    confirmedRegistrationCount,
    lastTicket,
    closedThrough,
    openOffers,
    offerGeneration,
    roundTimer,
    reminderClock,
    progressionRevision,
    ...fields
  } = patch;
  await ctx.db.patch("tournaments", id, fields);
  const queue = defined({
    lastTicket,
    closedThrough,
    openOffers,
    offerGeneration,
  });
  if (Object.keys(queue).length) await changeWaitlist(ctx, id, () => queue);
  const clock = defined({ roundTimer, reminderClock, progressionRevision });
  if (Object.keys(clock).length) {
    const row = await ctx.db
      .query("tournamentClocks")
      .withIndex("by_tournamentId", (q) => q.eq("tournamentId", id))
      .unique();
    if (!row) throw new Error("No clock has run in this tournament");
    await ctx.db.patch("tournamentClocks", row._id, clock);
  }
  if (confirmedRegistrationCount !== undefined)
    await seedSeatsTaken(
      ctx,
      (await ctx.db.get("tournaments", id))!,
      confirmedRegistrationCount,
    );
}

function defined<T extends object>(values: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(values).filter(([, value]) => value !== undefined),
  ) as Partial<T>;
}

// For rawSeed: seats taken by no one in particular.
export async function seedSeatsTaken(
  ctx: MutationCtx,
  owner: Parameters<typeof resizeSeats>[1],
  taken: number,
) {
  await deleteSeats(ctx, owner._id);
  await ctx.db.insert("seatCounts", { ownerId: owner._id, shard: 0, taken });
  await resizeSeats(ctx, owner);
}

// The standings an entrant sees, joined the way the apps join them
// (useLatestStandings): the table, then the viewer's own place marked on it.
export async function playerStandings(
  viewer: Pick<TestConvex<typeof schema>, "query">,
  args: { tournamentId: Id<"tournaments"> },
) {
  const table = await privateStandings(viewer, args);
  return markOwnRow(
    table,
    await viewer.query(api.tournaments.player.getMyStanding, args),
  );
}

// The table alone, read the way an entrant reads one that isn't public.
export async function privateStandings(
  viewer: Pick<TestConvex<typeof schema>, "query">,
  args: { tournamentId: Id<"tournaments"> },
) {
  const { getStandingsKey, getStandingsTable } = api.tournaments.player;
  const grant = await viewer.query(getStandingsKey, args);
  return grant === null
    ? null
    : await viewer.query(getStandingsTable, { ...args, key: grant.key });
}

// A round's stored standings in rank order, each with the history the next
// round folds from.
export async function storedStandings(
  ctx: QueryCtx,
  roundId: Id<"tournamentRounds">,
) {
  const round = await ctx.db.get("tournamentRounds", roundId);
  if (!round) return [];
  const histories = await standingsHistory(ctx, round);
  return (await standingsInRankOrder(ctx, round)).map((row) => ({
    ...row,
    ...histories.get(row.playerId)!,
  }));
}

export async function storedStanding(
  ctx: QueryCtx,
  roundId: Id<"tournamentRounds">,
  playerId: Id<"tournamentRegistrations">,
) {
  const rows = await storedStandings(ctx, roundId);
  return rows.find((row) => row.playerId === playerId) ?? null;
}

// The labeled escape hatch for fixture state the public mutations cannot
// produce. Scenario helpers build through the same mutations real clients
// call, so a fixture cannot drift from write policy; a raw write here must
// name the invariant it deliberately sidesteps, and must not repair a counter
// or stamp the scenario is meant to exercise.
export async function rawSeed<T>(
  t: TestConvex<typeof schema>,
  reason: string,
  seed: (ctx: MutationCtx) => Promise<T>,
): Promise<T> {
  if (!reason.trim()) {
    throw new Error("A raw seed must say why the public seam can't build it");
  }
  return await t.run(seed);
}

// Registrations belong to participants (ADR 0002), so spec seeding that
// inserts registrations directly must create the identity hop registerSelf
// performs: a participant row linked to the player's user account.
// Get-or-create, because exactly one participant may exist per user and
// suites seed the same user into several tournaments.
export async function insertLinkedParticipant(
  ctx: MutationCtx,
  userId: Id<"users">,
): Promise<Id<"participants">> {
  const existing = await ctx.db
    .query("participants")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .unique();
  if (existing) {
    return existing._id;
  }
  return await ctx.db.insert("participants", {
    userId,
    updatedAt: Date.now(),
  });
}

// What every minted event public code looks like: 6 characters of the
// Crockford base32 alphabet (model/codes.ts), so suites assert on the shape
// instead of a particular random value.
export const PUBLIC_CODE_SHAPE = /^[0-9A-HJKMNP-TV-Z]{6}$/;

// A fixed, well-formed event public code for a row a suite inserts by hand
// (createTournament mints random ones): the number, zero-padded to the code's
// length. Digits are all in the code alphabet, so parsePublicCode accepts it.
export function specPublicCode(n: number) {
  return String(n).padStart(PUBLIC_CODE_LENGTH, "0");
}

export const organizerIdentity = {
  issuer: "https://convex.test",
  subject: "organizer",
  tokenIdentifier: "https://convex.test|organizer",
  email: "organizer@example.test",
  name: "Organizer",
};

// The 1-based numbered player identity every suite seeds players from.
export function playerIdentity(playerNumber: number) {
  return {
    issuer: "https://convex.test",
    subject: `player-${playerNumber}`,
    tokenIdentifier: `https://convex.test|player-${playerNumber}`,
    email: `player${playerNumber}@example.test`,
    name: `Player ${playerNumber}`,
  };
}

// Seeds the organizer user, with an owned active organization, that every
// suite starts from. By default the organizer's code is a random one, as
// upsertUser gives an account. Suites that also
// seed players by hand pass a publicCode above their players' range so the
// manually assigned codes never collide.
export async function seedOrganizer(
  t: TestConvex<typeof schema>,
  publicCode?: number,
) {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const userId = await ctx.db.insert("users", {
      tokenIdentifier: organizerIdentity.tokenIdentifier,
      publicCode: publicCode ?? (await mintUserPublicCode(ctx)),
      email: organizerIdentity.email,
      name: organizerIdentity.name,
      updatedAt: now,
    });
    const organizationId = await ctx.db.insert("organizations", {
      name: "Test Org",
      slug: "test-org",
      createdBy: userId,
      status: "active",
      reviewStatus: "approved",
      updatedAt: now,
    });
    await ctx.db.insert("organizationMemberships", {
      organizationId,
      userId,
      email: organizerIdentity.email,
      role: "owner",
      status: "active",
      updatedAt: now,
    });

    return { organizationId, userId };
  });
}

// Approves the name an organization currently has waiting, as the platform
// operator does. For suites that create organizations through
// createOrganizerOrganization, which start unreviewed.
export async function approveOrganization(
  t: TestConvex<typeof schema>,
  organizationId: Id<"organizations">,
) {
  const request = (
    await t.query(internal.organizationReviews.listPending, {})
  ).find((row) => row.organizationId === organizationId);
  if (!request) {
    throw new Error("The organization has no name awaiting review");
  }
  await t.mutation(internal.organizationReviews.approve, {
    organizationId,
    request: request.request,
    reviewer: "Operator",
  });
}

// Records a sweep at the phase's best-of for the listed player one in every
// open two-player match of the current round, then completes the round. Byes
// and results already on the board (a drop concession, a report) stand. The
// organizer records against unpublished pairings, and completeRound publishes
// a held round as part of the record, so no explicit publication happens
// here: suites that audit the publication seam see only what the lifecycle
// writes. Returns the round and each match's unordered registration-id pair
// for rematch assertions.
export async function playOutCurrentRound(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
) {
  const organizer = t.withIdentity(organizerIdentity);
  const round = await organizer.query(api.tournaments.rounds.getCurrentRound, {
    tournamentId,
  });
  if (!round) {
    throw new Error("No current round to play out");
  }
  const { phases } = await organizer.query(
    api.tournaments.lifecycle.getTournamentSetup,
    { tournamentId },
  );
  const phase = phases.find((item) => item._id === round.tournamentPhaseId);
  if (!phase) {
    throw new Error("Current round's phase not found");
  }
  const gameWins = requiredGameWins(phase.bestOf);
  const pairings = await organizer.query(
    api.tournaments.rounds.listRoundPairings,
    { roundId: round._id },
  );
  const pairKeys: string[] = [];
  for (const { match, players } of pairings) {
    if (players.length !== 2) {
      continue;
    }
    pairKeys.push(
      players
        .map((player) => player.playerId)
        .sort()
        .join("+"),
    );
    if (match.matchStatus !== "upcoming") {
      continue;
    }
    await organizer.mutation(api.tournaments.rounds.recordMatchResult, {
      matchId: match._id,
      playerOneRegistrationId: players[0].playerId,
      playerTwoRegistrationId: players[1].playerId,
      playerOneGameWins: gameWins,
      playerTwoGameWins: 0,
    });
  }
  await organizer.mutation(api.tournaments.rounds.completeRound, {
    roundId: round._id,
  });
  return { round, pairKeys };
}

type TournamentPhaseInputs = FunctionArgs<
  typeof api.tournaments.lifecycle.createTournamentWithPhases
>["phases"];

// Creates and publishes a phased tournament, then admits playerCount players
// (numbered 1..N as playerIdentity numbers) through registerSelf, so their
// accounts, participants, registrations, name stamps, the confirmed count, and
// the player_registered audit events all come from production writes.
// Capacity grows to fit the field. The knobs cover the ways suites
// deliberately shape it:
//   - tiebreak "descending" makes equal records rank in player-number order
//     (keeping e.g. the round-one bye on the highest player number);
//     "ascending" reverses that.
//   - playerNames replaces the identities' "Player N" names, in player order;
//     each reaches the account and the registration's stamps the way a
//     provider name does at sign-in. An email address is stored directly
//     (storeEmailName), because no writer accepts one.
export async function seedTournamentWithPlayers(
  t: TestConvex<typeof schema>,
  options: {
    name: string;
    playerCount: number;
    format?: "standard" | "draft";
    phases?: TournamentPhaseInputs;
    autoPublishPairings?: boolean;
    tiebreak?: "ascending" | "descending";
    playerNames?: string[];
  },
) {
  const {
    name,
    playerCount,
    format = "standard",
    phases = [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 3 }],
    autoPublishPairings = true,
    tiebreak = "ascending",
    playerNames,
  } = options;
  const { organizationId } = await seedOrganizer(t);
  const organizer = t.withIdentity(organizerIdentity);
  const tournamentId: Id<"tournaments"> = await organizer.mutation(
    api.tournaments.lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name,
      startDate: Date.now(),
      playerCapacity: Math.max(16, playerCount),
      format,
      phases,
    },
  );
  await organizer.mutation(
    api.tournaments.lifecycle.updatePairingsAutoPublish,
    {
      tournamentId,
      autoPublishPairings,
    },
  );
  await organizer.mutation(api.tournaments.lifecycle.publishTournament, {
    tournamentId,
  });
  const registrationIds = await registerPlayers(t, tournamentId, playerCount, {
    tiebreak,
    playerNames,
  });

  return { tournamentId, registrationIds };
}

// Puts an email address where a player's name goes. Every writer refuses one,
// and readers must still withhold it from other players.
export async function storeEmailName(
  t: TestConvex<typeof schema>,
  registrationId: Id<"tournamentRegistrations">,
  name: string,
) {
  await rawSeed(
    t,
    "no writer accepts an email address as a player's name",
    async (ctx) => {
      await ctx.db.patch("tournamentRegistrations", registrationId, {
        playerName: name,
        organizerLabel: name,
      });
      const entry = (await ctx.db.get(
        "tournamentRegistrations",
        registrationId,
      ))!;
      const person = await ctx.db.get("participants", entry.participantId);
      if (person?.userId) await ctx.db.patch("users", person.userId, { name });
    },
  );
}

// Players 1..playerCount (playerIdentity numbers) each register themselves
// for a tournament open for registration, exactly as a signed-in player
// does: registerSelf creates the account, participant, and stamped row,
// takes the seat, and logs player_registered. Options as for
// seedTournamentWithPlayers; tiebreak defaults to "ascending", and a
// function supplies each player's value from their number instead (called
// in player order, so a seeded generator stays reproducible).
export async function registerPlayers(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
  playerCount: number,
  options: {
    tiebreak?: "ascending" | "descending" | ((playerNumber: number) => number);
    playerNames?: string[];
  } = {},
): Promise<Id<"tournamentRegistrations">[]> {
  const { tiebreak = "ascending", playerNames } = options;
  const tiebreakFor =
    typeof tiebreak === "function"
      ? tiebreak
      : tiebreak === "descending"
        ? (playerNumber: number) => 100_000 - playerNumber
        : (playerNumber: number) => playerNumber;
  const registrationIds: Id<"tournamentRegistrations">[] = [];
  for (let playerNumber = 1; playerNumber <= playerCount; playerNumber += 1) {
    const identity = playerIdentity(playerNumber);
    const name = playerNames?.[playerNumber - 1] ?? identity.name;
    const stored = isEmailShaped(name);
    const player = t.withIdentity({
      ...identity,
      name: stored ? identity.name : name,
    });
    const registrationId = await player.mutation(
      api.tournaments.registrations.registerSelf,
      { tournamentId },
    );
    if (stored) await storeEmailName(t, registrationId, name);
    registrationIds.push(registrationId);
  }
  await rawSeed(
    t,
    "registerSelf hashes the tournament seed with each player's code into tiebreakRandom; the scenario pins it so equal records rank in a chosen order",
    async (ctx) => {
      for (const [index, registrationId] of registrationIds.entries()) {
        await ctx.db.patch("tournamentRegistrations", registrationId, {
          tiebreakRandom: tiebreakFor(index + 1),
        });
      }
    },
  );
  return registrationIds;
}

// The player's match in the given round of the tournament.
export async function matchForPlayer(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
  roundNumber: number,
  registrationId: Id<"tournamentRegistrations">,
) {
  return await t.run(async (ctx) => {
    const playerRows = await ctx.db
      .query("tournamentMatchPlayers")
      .withIndex("by_playerId_and_tournamentRoundId", (q) =>
        q.eq("playerId", registrationId),
      )
      .take(16);
    for (const playerRow of playerRows) {
      const match = await ctx.db.get(
        "tournamentMatches",
        playerRow.tournamentMatchId,
      );
      if (!match || match.tournamentId !== tournamentId) {
        continue;
      }
      const round = await ctx.db.get(
        "tournamentRounds",
        match.tournamentRoundId,
      );
      if (round?.roundNumber === roundNumber) {
        return match;
      }
    }
    throw new Error("Match not found in test setup");
  });
}

// Resolves the opponent's 1-based player number in a two-player match, so
// tests don't depend on which pairing the seeded shuffle produced.
export async function opponentNumber(
  t: TestConvex<typeof schema>,
  matchId: Id<"tournamentMatches">,
  myRegistrationId: Id<"tournamentRegistrations">,
  registrationIds: Id<"tournamentRegistrations">[],
) {
  const opponentId = await t.run(async (ctx) => {
    const players = await ctx.db
      .query("tournamentMatchPlayers")
      .withIndex("by_tournamentMatchId_and_playerId", (q) =>
        q.eq("tournamentMatchId", matchId),
      )
      .take(2);
    return (
      players.find((player) => player.playerId !== myRegistrationId)
        ?.playerId ?? null
    );
  });
  const index = opponentId ? registrationIds.indexOf(opponentId) : -1;
  if (index < 0) {
    throw new Error("Opponent not found for match");
  }
  return index + 1;
}

// A registered player who is not in the given match (e.g. someone playing at
// another table), for outsider-rejection and cross-table checks.
export async function outsiderNumber(
  t: TestConvex<typeof schema>,
  matchId: Id<"tournamentMatches">,
  registrationIds: Id<"tournamentRegistrations">[],
) {
  const participantIds = await t.run(async (ctx) => {
    const players = await ctx.db
      .query("tournamentMatchPlayers")
      .withIndex("by_tournamentMatchId_and_playerId", (q) =>
        q.eq("tournamentMatchId", matchId),
      )
      .take(2);
    return players.map((player) => player.playerId);
  });
  const index = registrationIds.findIndex((id) => !participantIds.includes(id));
  if (index < 0) {
    throw new Error("No outsider available for match");
  }
  return index + 1;
}

// The first phase's current round, straight from the database.
export async function currentRound(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
) {
  return await t.run(async (ctx) => {
    const phase = await ctx.db
      .query("tournamentPhases")
      .withIndex("by_tournamentId_and_phaseOrder", (q) =>
        q.eq("tournamentId", tournamentId).eq("phaseOrder", 1),
      )
      .unique();
    const round = await ctx.db.get(
      "tournamentRounds",
      phase!.phaseCurrentRound!,
    );
    if (!round) {
      throw new Error("Current round missing in test setup");
    }
    return round;
  });
}

// Read the organizer's actual roster projection before sending the command.
export async function reviewRosterRow(
  organizer: Pick<TestConvex<typeof schema>, "query">,
  registrationId: Id<"tournamentRegistrations">,
) {
  const tournamentId = await organizer.query(
    async (ctx) =>
      (await ctx.db.get("tournamentRegistrations", registrationId))!
        .tournamentId,
  );
  const readPage = (cursor: string | null) =>
    organizer.query(api.tournaments.registrations.listRegistrationPage, {
      tournamentId,
      paginationOpts: { cursor, numItems: 100 },
    });
  let cursor: string | null = null;
  do {
    const page = await readPage(cursor);
    const row = page.page.find(
      (entry) => entry.registration._id === registrationId,
    );
    if (row) return row;
    if (page.isDone) break;
    cursor = page.continueCursor;
  } while (cursor);
  throw new Error("Registration unavailable");
}

export async function reviewReinstatement(
  organizer: Pick<TestConvex<typeof schema>, "query">,
  registrationId: Id<"tournamentRegistrations">,
) {
  const row = await reviewRosterRow(organizer, registrationId);
  if (!row.canReinstate || row.reinstateVersion === undefined)
    throw new Error("Reinstatement unavailable");
  return {
    registrationId,
    expectedRevision: row.registration.admissionRevision,
    expectedEffect: "reinstate" as const,
    expectedReinstateVersion: row.reinstateVersion,
  };
}

export async function organizerReinstate(
  organizer: Pick<TestConvex<typeof schema>, "query" | "mutation">,
  registrationId: Id<"tournamentRegistrations">,
) {
  return organizer.mutation(
    api.tournaments.registrations.reinstateRegistration,
    await reviewReinstatement(organizer, registrationId),
  );
}

// A round's pairings under the organizer's names, joined as the app joins
// them (use-round-pairings.ts).
export async function labeledPairings(
  staff: Pick<TestConvex<typeof schema>, "query">,
  tournamentId: Id<"tournaments">,
  roundId: Id<"tournamentRounds">,
) {
  const [pairings, labels] = await Promise.all([
    staff.query(api.tournaments.rounds.listRoundPairings, { roundId }),
    staff.query(api.tournaments.rounds.listRoundPlayerLabels, { tournamentId }),
  ]);
  const names = new Map(labels.map((row) => [row.registrationId, row.label]));
  return pairings.map(({ match, players }) => ({
    match,
    players: players.map((player) => ({
      ...player,
      playerName: names.get(player.playerId) ?? player.playerName,
    })),
  }));
}

export async function reviewOrganizerDrop(
  organizer: Pick<TestConvex<typeof schema>, "query">,
  registrationId: Id<"tournamentRegistrations">,
) {
  const row = await reviewRosterRow(organizer, registrationId);
  if (row.dropToken) {
    const args = { registrationId, expectedDropToken: row.dropToken };
    const review = await organizer.query(
      api.tournaments.registrations.getDropReview,
      args,
    );
    if (!review) throw new Error("Organizer drop review unavailable");
    return { registrationId, expectedDropToken: review.dropToken };
  }
  throw new Error("Organizer drop unavailable");
}

export async function organizerDrop(
  organizer: Pick<TestConvex<typeof schema>, "query" | "mutation">,
  registrationId: Id<"tournamentRegistrations">,
) {
  return organizer.mutation(
    api.tournaments.registrations.dropRegistration,
    await reviewOrganizerDrop(organizer, registrationId),
  );
}

export async function reviewAndDrop(
  player: Pick<TestConvex<typeof schema>, "query" | "mutation">,
  tournamentId: Id<"tournaments">,
) {
  const review = await player.query(api.tournaments.player.getMyCurrentMatch, {
    tournamentId,
  });
  if (!review.dropToken) throw new Error("Self-drop unavailable");
  return player.mutation(api.tournaments.player.dropSelf, {
    tournamentId,
    expectedDropToken: review.dropToken,
  });
}

// The player's order as the apps show it at `now`, with the outcome picked
// from the two sides of the refund cutoff.
export async function orderNow(
  player: Pick<TestConvex<typeof schema>, "query">,
  event: PaymentEvent,
  now = Date.now(),
) {
  const order =
    "tournamentId" in event
      ? await player.query(api.payments.queries.getMyEntryOrder, event)
      : await player.query(api.payments.queries.getMyBadgeOrder, event);
  return order && orderAt(order, now);
}

// Exercise the same quote → confirmation protocol as the payment panels.
export async function cancelRegistrationAsPlayer(
  player: ReturnType<TestConvex<typeof schema>["withIdentity"]>,
  tournamentId: Id<"tournaments">,
) {
  const order = await orderNow(player, { tournamentId });
  const entry = await player.query(
    api.tournaments.registrations.getMyRegistration,
    { tournamentId },
  );
  return await player.mutation(
    api.tournaments.registrations.cancelMyRegistration,
    {
      tournamentId,
      expectedRevision: entry?.admissionRevision,
      expectedCancellation: order?.cancelOutcome
        ? { orderId: order.orderId, outcome: order.cancelOutcome }
        : undefined,
    },
  );
}

export async function cancelBadgeAsPlayer(
  player: ReturnType<TestConvex<typeof schema>["withIdentity"]>,
  conventionId: Id<"conventions">,
) {
  const order = await orderNow(player, { conventionId });
  const badge = await player.query(api.conventions.registrations.getMyBadge, {
    conventionId,
  });
  return await player.mutation(api.conventions.registrations.cancelMyBadge, {
    conventionId,
    expectedRevision: badge?.admissionRevision,
    expectedCancellation: order?.cancelOutcome
      ? { orderId: order.orderId, outcome: order.cancelOutcome }
      : undefined,
  });
}

type PaymentEvent =
  { tournamentId: Id<"tournaments"> } | { conventionId: Id<"conventions"> };

// The entry an order or refund pays for, from whichever table its owner names.
export async function registrationOf(
  t: TestConvex<typeof schema>,
  row: Pick<
    Doc<"paymentOrders">,
    "tournamentId" | "conventionId" | "registrationId"
  >,
) {
  const entry = await t.run((ctx) => registrationForOrder(ctx, row));
  if (!entry) throw new Error("Registration missing for the money row");
  return entry.registration;
}

// Read the return page as the payer, including the public event lookup.
// A stored order alone doesn't prove that the page can display it.
export async function paymentReturnForPlayer(
  player: ReturnType<TestConvex<typeof schema>["withIdentity"]>,
  event: PaymentEvent,
) {
  const id = "tournamentId" in event ? event.tournamentId : event.conventionId;
  const publicCode = await player.run(
    async (ctx) =>
      ("tournamentId" in event
        ? await ctx.db.get("tournaments", event.tournamentId)
        : await ctx.db.get("conventions", event.conventionId))!.publicCode,
  );
  const now = Date.now();
  if ("tournamentId" in event) {
    const page = await player.query(
      api.tournaments.lifecycle.getPublicTournament,
      { publicCode },
    );
    if (page?.tournament._id !== id) throw new Error("Tournament unavailable");
    return {
      entry: await player.query(
        api.tournaments.registrations.getMyRegistration,
        event,
      ),
      order: await orderNow(player, event, now),
    };
  }
  const page = await player.query(
    api.conventions.lifecycle.getPublicConvention,
    { publicCode },
  );
  if (page?.convention._id !== id) throw new Error("Convention unavailable");
  return {
    entry: await player.query(api.conventions.registrations.getMyBadge, event),
    order: await orderNow(player, event, now),
  };
}

// With the scheduler paused after a repeat cancellation, run the event's
// cancellation sweep and settle just the fee remainder through the mock.
export async function refundFeesFirst(
  t: TestConvex<typeof schema>,
  event: PaymentEvent,
  orderId: Id<"paymentOrders">,
) {
  const owner = t.withIdentity(organizerIdentity);
  if ("tournamentId" in event) {
    await owner.mutation(api.tournaments.lifecycle.cancelTournament, event);
  } else {
    await owner.mutation(api.conventions.lifecycle.cancelConvention, event);
  }
  await t.mutation(internal.payments.refunds.cancelEventPaymentsSweep, event);
  const rows = await t.run((ctx) =>
    ctx.db
      .query("paymentRefunds")
      .withIndex("by_orderId", (q) => q.eq("orderId", orderId))
      .take(4),
  );
  const fees = rows.find(
    (row) =>
      row.reason === "tournament_cancelled" ||
      row.reason === "convention_cancelled",
  );
  if (!fees) throw new Error("No fee remainder queued");
  await t.action(internal.payments.refunds.executeRefund, {
    refundId: fees._id,
  });
}

// On-demand hours that cover the calendar day an instant falls on.
export function wholeDay(instant: number, timeZone = "UTC") {
  const day = moment.tz(instant, timeZone).startOf("day");
  return {
    opensAt: day.valueOf(),
    closesAt: day.clone().add(1, "day").startOf("day").valueOf() - 1,
  };
}
