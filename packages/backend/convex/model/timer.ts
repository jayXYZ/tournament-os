import type { Infer } from "convex/values";
import { DEFAULT_BUILD_DURATION_MS } from "@paper-pairings/shared/draft";
import { liveDraftPhase } from "./draft";
import { checkDeckPairing, type expectedDeckCheck } from "./deckChecks";
import { recordFact } from "./outbox";
import {
  DEFAULT_ROUND_DURATION_MS,
  MAX_MATCH_TIME_EXTENSION_MINUTES,
  MAX_MATCH_TIME_EXTENSION_REASON_LENGTH,
  MAX_TIMER_ADJUST_MS,
  MIN_MATCH_TIME_EXTENSION_MINUTES,
  isValidMatchTimeExtensionMinutes,
  isValidRoundDurationMs,
  minutesToDurationMs,
  overtimeCreditAt,
} from "@paper-pairings/shared/timer-utils";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
  auditMatchPlayerRefs,
  logAuditEvent,
  type TournamentAuditEvent,
} from "./auditLog";
import { userError } from "./errors";
import {
  requireCompetition,
  type TournamentAccess,
  matchPlayers,
  requirePublishedCurrentRound,
  roundMatches,
} from "./tournaments";

// The organizer controls for the tournament's single live round timer
// (stored on the tournament doc, see schema.ts). Every write here is an
// organizer action — the countdown itself ticks client-side against the
// stored anchors, so there are no per-second writes. Overtime is never
// stored; a running timer whose endsAt has passed simply reads as negative
// remaining time.
//
// Each control owns its validation, the write, and its audit event (see
// docs/audit-policy.md): one round_timer_changed row per change, carrying the
// timer before and after. Lifecycle-driven cleanup (completeRound, rewind,
// cancel) is not a control and stays inside the enclosing lifecycle event.

type TimerOperation = Extract<
  TournamentAuditEvent,
  { type: "round_timer_changed" }
>["operation"];

async function writeTimer(
  ctx: MutationCtx,
  { tournament, user }: TournamentAccess,
  operation: TimerOperation,
  roundTimer: Doc<"tournaments">["roundTimer"],
  now: number,
) {
  // Patching undefined removes the field (clearTimer). Even an adjustment
  // invalidates a pending reset or round completion that would erase it.
  await ctx.db.patch("tournaments", tournament._id, {
    roundTimer,
    progressionRevision: (tournament.progressionRevision ?? 0) + 1,
    updatedAt: now,
  });
  // Player reminders follow a round's clock. Deck building has none.
  const roundId = (roundTimer ?? tournament.roundTimer)!.roundId;
  if (roundId)
    await recordFact(ctx, tournament._id, {
      kind: "timer_changed",
      roundId,
      operation,
      timer: roundTimer ?? null,
    });
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor: user,
    actorRole: "organizer",
    event: {
      type: "round_timer_changed",
      operation,
      previousTimer: tournament.roundTimer ?? null,
      timer: roundTimer ?? null,
    },
  });
}

// The default length new timers start with. Re-saving the current value is
// a no-op, so it writes and logs nothing.
export async function setRoundDuration(
  ctx: MutationCtx,
  access: TournamentAccess,
  args: { durationMs: number },
) {
  const { tournament, user } = access;
  requireCompetition(tournament);
  if (tournament.lifecycle === "cancelled") {
    throw userError("Tournament has been cancelled");
  }
  const durationMs = validDurationMs(args.durationMs);
  if (durationMs === tournament.roundDurationMs) {
    return tournament._id;
  }
  await ctx.db.patch("tournaments", tournament._id, {
    roundDurationMs: durationMs,
    progressionRevision: (tournament.progressionRevision ?? 0) + 1,
    updatedAt: Date.now(),
  });
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor: user,
    actorRole: "organizer",
    event: {
      type: "round_duration_changed",
      previousDurationMs: tournament.roundDurationMs ?? null,
      durationMs,
    },
  });
  await recordFact(ctx, tournament._id, {
    kind: "duration_changed",
    durationMs,
  });
  return tournament._id;
}

// How long players get to build after a draft. A running clock keeps the
// length it started with: adjust that one from the timer itself.
export async function setBuildDuration(
  ctx: MutationCtx,
  { tournament, user }: TournamentAccess,
  args: { durationMs: number },
) {
  if (tournament.format !== "draft") {
    throw userError("Only draft events have a deck building period");
  }
  if (tournament.lifecycle === "cancelled") {
    throw userError("Tournament has been cancelled");
  }
  const durationMs = validDurationMs(args.durationMs);
  if (durationMs === tournament.buildDurationMs) {
    return tournament._id;
  }
  await ctx.db.patch("tournaments", tournament._id, {
    buildDurationMs: durationMs,
    progressionRevision: (tournament.progressionRevision ?? 0) + 1,
    updatedAt: Date.now(),
  });
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor: user,
    actorRole: "organizer",
    event: {
      type: "build_duration_changed",
      previousDurationMs: tournament.buildDurationMs ?? null,
      durationMs,
    },
  });
  return tournament._id;
}

// The steps of a clock, for the tournament's and for one typed in on a
// broadcast (model/manualEvent.ts). None of them writes.
type Timer = NonNullable<Doc<"tournaments">["roundTimer"]>;

export function runningClock(durationMs: number, now: number) {
  return {
    kind: "running" as const,
    startedAt: now,
    durationMs: validDurationMs(durationMs),
    endsAt: now + durationMs,
  };
}

export function pausedClock(
  timer: Timer | null | undefined,
  now: number,
): Timer {
  if (timer?.kind !== "running") {
    throw userError("Timer is not running");
  }
  const { endsAt, ...rest } = timer;
  // Negative when pausing in overtime; resume picks up mid-overtime.
  return { ...rest, kind: "paused", remainingMs: endsAt - now };
}

export function resumedClock(
  timer: Timer | null | undefined,
  now: number,
): Timer {
  if (timer?.kind !== "paused") {
    throw userError("Timer is not paused");
  }
  const { remainingMs, ...rest } = timer;
  return { ...rest, kind: "running", endsAt: now + remainingMs };
}

export function adjustedClock(
  timer: Timer | null | undefined,
  deltaMs: number,
): Timer {
  if (!timer) {
    throw userError("No timer to adjust");
  }
  if (
    !Number.isInteger(deltaMs) ||
    deltaMs === 0 ||
    Math.abs(deltaMs) > MAX_TIMER_ADJUST_MS
  ) {
    throw userError("Invalid timer adjustment");
  }
  const durationMs = Math.max(timer.durationMs + deltaMs, 0);
  return timer.kind === "running"
    ? { ...timer, endsAt: timer.endsAt + deltaMs, durationMs }
    : { ...timer, remainingMs: timer.remainingMs + deltaMs, durationMs };
}

// Starts the deck building clock as part of ending the draft
// (model/progression.ts startDeckBuilding), which logs both as one event.
export async function startBuildClock(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
) {
  const now = Date.now();
  const durationMs = tournament.buildDurationMs ?? DEFAULT_BUILD_DURATION_MS;
  await ctx.db.patch("tournaments", tournament._id, {
    roundTimer: runningClock(durationMs, now),
    progressionRevision: (tournament.progressionRevision ?? 0) + 1,
    updatedAt: now,
  });
  return durationMs;
}

// A deck building clock has no round to name.
type ReviewedTimer = { roundId?: Id<"tournamentRounds">; revision: number };

// Starting overwrites any existing timer (restart semantics); the UI gates
// restarting a live timer behind a hold-to-confirm control.
export async function startTimer(
  ctx: MutationCtx,
  access: TournamentAccess,
  args: { durationMs?: number; expectedTimer?: ReviewedTimer },
) {
  const { tournament } = access;
  // Between a draft and its first round the only clock is deck building's.
  const drafted = await liveDraftPhase(ctx, tournament);
  if (drafted) {
    if (drafted.draftStatus !== "building") {
      throw userError("Start deck building when the draft is over");
    }
    if (
      args.expectedTimer &&
      (args.expectedTimer.roundId ||
        tournament.roundTimer ||
        args.expectedTimer.revision !== (tournament.progressionRevision ?? 0))
    ) {
      throw userError("The timer changed. Review it before starting it.");
    }
    const now = Date.now();
    const durationMs =
      args.durationMs ??
      tournament.buildDurationMs ??
      DEFAULT_BUILD_DURATION_MS;
    await writeTimer(
      ctx,
      access,
      "started",
      runningClock(durationMs, now),
      now,
    );
    return tournament._id;
  }
  const round = await requirePublishedCurrentRound(ctx, tournament);
  if (
    args.expectedTimer &&
    (round._id !== args.expectedTimer.roundId ||
      tournament.roundTimer ||
      args.expectedTimer.revision !== (tournament.progressionRevision ?? 0))
  ) {
    throw userError(
      "The round or timer changed. Review the timer before starting it.",
    );
  }
  const durationMs =
    args.durationMs ?? tournament.roundDurationMs ?? DEFAULT_ROUND_DURATION_MS;
  const now = Date.now();
  await writeTimer(
    ctx,
    access,
    "started",
    { ...runningClock(durationMs, now), roundId: round._id },
    now,
  );
  if (!round.clockStarted) {
    await ctx.db.patch("tournamentRounds", round._id, { clockStarted: true });
    await recordFact(ctx, tournament._id, {
      kind: "round_started",
      roundId: round._id,
    });
  }
  await resetOvertimeCredits(ctx, round, now);
  return tournament._id;
}

// An overtime credit measures overtime on the timer it was granted against.
// A (re)started timer has run none, so a credit kept across the restart would
// hand the match that stale overtime as extra time on top of its extension.
async function resetOvertimeCredits(
  ctx: MutationCtx,
  round: Doc<"tournamentRounds">,
  now: number,
) {
  for (const match of await roundMatches(ctx, round._id)) {
    if (match.timeExtension && match.timeExtension.overtimeCreditMs !== 0) {
      await ctx.db.patch("tournamentMatches", match._id, {
        timeExtension: { ...match.timeExtension, overtimeCreditMs: 0 },
        updatedAt: now,
      });
    }
  }
}

// Which clock a pause, resume or adjustment was pressed for. Every start makes
// a new startedAt and nothing else changes it, so a press sent late (Convex
// holds the ones made offline) never touches the next round's clock.
type PressedClock = { startedAt: number };

function pressedTimer(
  { roundTimer }: Doc<"tournaments">,
  { startedAt }: PressedClock,
) {
  if (roundTimer && roundTimer.startedAt !== startedAt) {
    throw userError("The timer changed. Check it and try again.");
  }
  return roundTimer;
}

export async function pauseTimer(
  ctx: MutationCtx,
  access: TournamentAccess,
  pressed: PressedClock,
) {
  const { tournament } = access;
  const now = Date.now();
  const timer = pausedClock(pressedTimer(tournament, pressed), now);
  await writeTimer(ctx, access, "paused", timer, now);
  return tournament._id;
}

export async function resumeTimer(
  ctx: MutationCtx,
  access: TournamentAccess,
  pressed: PressedClock,
) {
  const { tournament } = access;
  const now = Date.now();
  const timer = resumedClock(pressedTimer(tournament, pressed), now);
  await writeTimer(ctx, access, "resumed", timer, now);
  return tournament._id;
}

export async function adjustTimer(
  ctx: MutationCtx,
  access: TournamentAccess,
  args: PressedClock & { deltaMs: number },
) {
  const { tournament } = access;
  const timer = adjustedClock(pressedTimer(tournament, args), args.deltaMs);
  await writeTimer(ctx, access, "adjusted", timer, Date.now());
  return tournament._id;
}

export async function clearTimer(
  ctx: MutationCtx,
  access: TournamentAccess,
  expectedTimer?: ReviewedTimer,
) {
  const { tournament } = access;
  if (
    expectedTimer &&
    (expectedTimer.roundId !== tournament.roundTimer?.roundId ||
      expectedTimer.revision !== (tournament.progressionRevision ?? 0))
  ) {
    throw userError("The timer changed. Review the timer before resetting it.");
  }
  // Idempotent: clearing an absent timer is a no-op, not an error, and
  // appends nothing.
  if (tournament.roundTimer) {
    await writeTimer(ctx, access, "cleared", undefined, Date.now());
  }
  return tournament._id;
}

// A finished match has no time left to run: it cannot take a new or changed
// extension, and its players go back to the round's own clock (playerView).
export function isMatchFinished(match: Doc<"tournamentMatches">) {
  return match.matchStatus === "completed" || match.matchStatus === "cancelled";
}

type ExtensionReview = {
  expectedRevision?: number;
  expectedDeckCheck?: Infer<typeof expectedDeckCheck>;
};

type ExtensionAccess =
  | TournamentAccess
  | (Pick<TournamentAccess, "user" | "tournament"> & { actorRole: "judge" });

// Grants or changes one match's Match Time Extension (see CONTEXT.md). Only
// a match of the live, published round still awaiting its result can be
// extended: the extension rides the round timer, which exists for that round
// alone, and a finished match has no time left to extend. Re-saving the same
// minutes and reason is a no-op that writes and logs nothing.
export async function setMatchTimeExtension(
  ctx: MutationCtx,
  access: ExtensionAccess,
  match: Doc<"tournamentMatches">,
  args: ExtensionReview & { minutes: number; reason?: string },
) {
  if (!isValidMatchTimeExtensionMinutes(args.minutes)) {
    throw userError(
      `Time extensions must be whole minutes from ${MIN_MATCH_TIME_EXTENSION_MINUTES} to ${MAX_MATCH_TIME_EXTENSION_MINUTES}`,
    );
  }
  const reason = cleanExtensionReason(args.reason);
  const { round, players } = await requireExtendableMatch(
    ctx,
    access.tournament,
    match,
    args.expectedDeckCheck,
  );
  if (isMatchFinished(match)) {
    throw userError("This match is already finished");
  }
  requireUnchangedExtension(match, args.expectedRevision);

  const extensionMs = minutesToDurationMs(args.minutes);
  const previous = match.timeExtension;
  if (previous?.extensionMs === extensionMs && previous.reason === reason) {
    return match._id;
  }
  const now = Date.now();
  await ctx.db.patch("tournamentMatches", match._id, {
    timeExtension: {
      extensionMs,
      // Anchored at the first grant only: an edit changes the amount, not
      // where the match's extra time is counted from.
      overtimeCreditMs:
        previous?.overtimeCreditMs ??
        overtimeCreditAt(access.tournament.roundTimer, now),
      reason,
      setByUserId: access.user._id,
      setAt: now,
    },
    timeExtensionRevision: timeExtensionRevision(match) + 1,
    updatedAt: now,
  });
  await logExtensionChange(ctx, access, round, match, players, {
    previousExtensionMs: previous?.extensionMs ?? null,
    extensionMs,
    reason: reason ?? null,
  });
  return match._id;
}

// Removes a match's extension. Allowed after the match's result is in, so a
// mistaken grant can still be taken back while the round is live; removing
// an absent extension is a no-op and logs nothing.
export async function clearMatchTimeExtension(
  ctx: MutationCtx,
  access: TournamentAccess,
  match: Doc<"tournamentMatches">,
  args: ExtensionReview = {},
) {
  const { round, players } = await requireExtendableMatch(
    ctx,
    access.tournament,
    match,
    args.expectedDeckCheck,
  );
  requireUnchangedExtension(match, args.expectedRevision);
  const previous = match.timeExtension;
  if (!previous) {
    return match._id;
  }
  await ctx.db.patch("tournamentMatches", match._id, {
    timeExtension: undefined,
    timeExtensionRevision: timeExtensionRevision(match) + 1,
    updatedAt: Date.now(),
  });
  await logExtensionChange(ctx, access, round, match, players, {
    previousExtensionMs: previous.extensionMs,
    extensionMs: null,
    reason: null,
  });
  return match._id;
}

async function requireExtendableMatch(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  match: Doc<"tournamentMatches">,
  review?: Infer<typeof expectedDeckCheck>,
) {
  if (match.tournamentId !== tournament._id) {
    throw new Error("Match does not belong to this tournament");
  }
  const round = await requirePublishedCurrentRound(ctx, tournament);
  if (match.tournamentRoundId !== round._id) {
    throw userError("Only matches in the current round can be extended");
  }
  const players = await matchPlayers(ctx, match._id);
  if (players.length < 2 || players.some((player) => player.isBye)) {
    throw userError("A bye has no match time to extend");
  }
  if (review) await checkDeckPairing(ctx, match, round, players, review);
  return { round, players };
}

// How many times the match's extension has been granted, changed, or removed.
export function timeExtensionRevision(match: Doc<"tournamentMatches">) {
  return match.timeExtensionRevision ?? 0;
}

// The staff dialog sends the revision it opened with. A save or removal from
// a form that another staff member's change has since made stale is refused,
// so it cannot silently take time back from the players. Omitted, the write
// is unconditional.
function requireUnchangedExtension(
  match: Doc<"tournamentMatches">,
  expectedRevision: number | undefined,
) {
  if (
    expectedRevision !== undefined &&
    timeExtensionRevision(match) !== expectedRevision
  ) {
    throw userError(
      "This match's time extension was just changed by someone else. Check it and try again.",
    );
  }
}

async function logExtensionChange(
  ctx: MutationCtx,
  access: ExtensionAccess,
  round: Doc<"tournamentRounds">,
  match: Doc<"tournamentMatches">,
  players: Doc<"tournamentMatchPlayers">[],
  change: {
    previousExtensionMs: number | null;
    extensionMs: number | null;
    reason: string | null;
  },
) {
  const { tournament, user } = access;
  await recordFact(ctx, tournament._id, {
    kind: "extension_changed",
    roundId: round._id,
    matchId: match._id,
    extensionMs: change.extensionMs,
  });
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor: user,
    actorRole: "actorRole" in access ? access.actorRole : "organizer",
    event: {
      type: "match_time_extension_changed",
      roundId: round._id,
      roundNumber: round.roundNumber,
      tableNumber: match.tableNumber ?? null,
      players: await auditMatchPlayerRefs(ctx, match, players),
      ...change,
    },
  });
}

// Empty and whitespace-only reasons are dropped rather than stored.
function cleanExtensionReason(reason: string | undefined) {
  const trimmed = reason?.trim();
  if (!trimmed) {
    return undefined;
  }
  if (trimmed.length > MAX_MATCH_TIME_EXTENSION_REASON_LENGTH) {
    throw userError(
      `Extension reason must be at most ${MAX_MATCH_TIME_EXTENSION_REASON_LENGTH} characters`,
    );
  }
  return trimmed;
}

function validDurationMs(value: number) {
  if (!isValidRoundDurationMs(value)) {
    throw userError("Invalid round duration");
  }
  return value;
}
