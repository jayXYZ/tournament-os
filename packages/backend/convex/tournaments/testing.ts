import { v } from "convex/values";

import { podSizes } from "@paper-pairings/shared/draft";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { internalMutation, mutation } from "../_generated/server";
import { requireActiveMembership } from "../model/access";
import { deleteTournamentOperationalDataBatch } from "../model/deletion";
import { writeDraftSeats } from "../model/draft";
import { userError } from "../model/errors";
import { requirePublishable } from "../model/organizationReview";
import {
  SWISS_FORMAT,
  type TournamentPhaseInput,
  defaultSwissRoundCount,
  requireCurrentPhase,
  requirePhase,
  requireResolvedPhaseTotalRounds,
  requireSwissPhase,
  openDraft,
  startBuilding,
  validRoundCount,
  writePhases,
} from "../model/phases";
import { advance, pairFirstRoundOfTournament } from "../model/progression";
import { activeRegistrations } from "../model/registrations";
import { closedRegistration } from "../model/registrationState";
import {
  createTournament as createTournamentModel,
  requireOrganizerAccess,
  requireRound,
  requireRoundForTournament,
  requireTestTournament,
  requireTournament,
  validCapacity,
} from "../model/tournaments";
import {
  SIMULATED_RESULTS_PER_BATCH,
  generateTestResults,
  requireTestConfig,
  seedTestPlayers as seedTestPlayersModel,
} from "../model/testing";
import { enforceRateLimit } from "../rateLimits";
import { competitiveFormatValidator } from "../validators";
import { reviseProgression } from "../model/clock";

type TestTournamentSeedArgs = {
  tournamentId: Id<"tournaments">;
  dummyPlayerCount: number;
  roundsToGenerate: number;
  seed: number;
};

// The single fixed-length Swiss phase every test tournament plays.
function testPhaseInput(roundsToGenerate: number): TournamentPhaseInput {
  return {
    phaseOrder: 1,
    phaseRoundMode: "fixed",
    phaseTotalRounds: roundsToGenerate,
  };
}

async function seedTestConfigAndPlayers(
  ctx: MutationCtx,
  args: TestTournamentSeedArgs,
) {
  await ctx.db.insert("tournamentTestConfigs", {
    tournamentId: args.tournamentId,
    dummyPlayerCount: args.dummyPlayerCount,
    roundsToGenerate: args.roundsToGenerate,
    seed: args.seed,
    updatedAt: Date.now(),
  });
  await seedTestPlayersModel(ctx, args.tournamentId, args.dummyPlayerCount);
}

async function resetTestTournamentBatch(
  ctx: MutationCtx,
  args: TestTournamentSeedArgs & { configId: Id<"tournamentTestConfigs"> },
) {
  const { tournamentId } = args;
  if (!(await deleteTournamentOperationalDataBatch(ctx, tournamentId))) {
    await ctx.scheduler.runAfter(
      0,
      internal.tournaments.testing.continueResetTestTournament,
      args,
    );
    return;
  }

  // The deletion cleared the seat counts and waitlist with the roster.
  const tournament = await ctx.db.get("tournaments", tournamentId);
  await ctx.db.patch("tournaments", tournamentId, {
    pendingCleanup: undefined,
    // The purged run gave an on-demand event a real start. Wait again.
    ...(tournament?.onDemand && { startDate: tournament.onDemand.closesAt }),
    checkInLocked: undefined,
    attendanceAtStart: undefined,
    standingsRewindRevision: (tournament?.standingsRewindRevision ?? 0) + 1,
    updatedAt: Date.now(),
  });
  await writePhases(
    ctx,
    tournamentId,
    [testPhaseInput(args.roundsToGenerate)],
    Date.now(),
  );
  await seedTestConfigAndPlayers(ctx, args);
}

export const createTestTournament = mutation({
  args: {
    organizationId: v.id("organizations"),
    name: v.optional(v.string()),
    startDate: v.optional(v.number()),
    playerCapacity: v.optional(v.number()),
    format: v.optional(competitiveFormatValidator),
    dummyPlayerCount: v.optional(v.number()),
    roundsToGenerate: v.optional(v.number()),
    seed: v.optional(v.number()),
    autoStart: v.optional(v.boolean()),
  },
  returns: v.id("tournaments"),
  handler: async (ctx, args): Promise<Id<"tournaments">> => {
    await enforceRateLimit(ctx, "createTournament");
    const dummyPlayerCount = validCapacity(args.dummyPlayerCount ?? 8);
    const playerCapacity = validCapacity(
      args.playerCapacity ?? dummyPlayerCount,
    );
    if (dummyPlayerCount > playerCapacity) {
      throw userError("Dummy player count cannot exceed capacity");
    }

    const { organization } = await requireActiveMembership(
      ctx,
      args.organizationId,
    );
    const now = Date.now();
    const roundsToGenerate = validRoundCount(
      args.roundsToGenerate ??
        defaultSwissRoundCount(
          args.format === "draft"
            ? Math.max(...podSizes(dummyPlayerCount))
            : dummyPlayerCount,
        ),
    );
    const seed = Math.trunc(args.seed ?? now);
    const {
      tournamentId,
      phaseIds: [phaseId],
    } = await createTournamentModel(ctx, {
      organizationId: args.organizationId,
      name: args.name ?? "Test Tournament",
      startDate: args.startDate ?? now,
      playerCapacity,
      format: args.format ?? "standard",
      isTestEvent: true,
      // Test events exercise pairing and results flows, not deck collection.
      decklistRequired: false,
      // Unlisted so a running test event is reachable by its public code (the
      // player controller uses it) without ever appearing in public listings.
      // autoStart never publishes, so an unreviewed organization's event must
      // start private here. Its organizers can still open it.
      visibility:
        organization.reviewStatus === "approved" ? "unlisted" : "private",
      // Mirror the test-config seed so pairings are reproducible across runs.
      seed,
      phases: [testPhaseInput(roundsToGenerate)],
    });

    await seedTestConfigAndPlayers(ctx, {
      tournamentId,
      dummyPlayerCount,
      roundsToGenerate,
      seed,
    });

    if (args.autoStart === true) {
      // Test seeding starts play straight from "setup" (the event is never
      // published), so it skips startTournament's gate and audit trail but
      // shares the one first-round pairing sequence with it.
      const tournament = await requireTournament(ctx, tournamentId);
      // A running event can be rewound to upcoming and opened, so starting one
      // needs what publishing it would.
      await requirePublishable(ctx, tournament);
      const registrations = await activeRegistrations(ctx, tournamentId);
      if (tournament.format === "draft") {
        await writeDraftSeats(
          ctx,
          tournament,
          await requirePhase(ctx, phaseId),
          registrations,
          1,
        );
        await openDraft(ctx, phaseId, 1);
        await startBuilding(ctx, phaseId);
        await ctx.db.patch("tournaments", tournamentId, { draftsSeated: 1 });
      }
      await pairFirstRoundOfTournament(ctx, {
        tournament,
        phase: await requirePhase(ctx, phaseId),
        registrations,
        startingTable: 1,
      });
    }

    return tournamentId;
  },
});

export const seedTestPlayers = mutation({
  args: {
    tournamentId: v.id("tournaments"),
    count: v.number(),
  },
  returns: v.object({
    tournamentId: v.id("tournaments"),
    addedCount: v.number(),
  }),
  handler: async (ctx, args) => {
    await enforceRateLimit(ctx, "seedTestPlayers");
    const { tournament } = await requireOrganizerAccess(ctx, args.tournamentId);
    requireTestTournament(tournament);
    if (
      tournament.lifecycle !== "upcoming" &&
      tournament.lifecycle !== "setup"
    ) {
      throw userError("Test players can only be added before play.");
    }
    const addedCount = await seedTestPlayersModel(
      ctx,
      args.tournamentId,
      args.count,
    );
    return { tournamentId: args.tournamentId, addedCount };
  },
});

export const generateTestRoundResults = mutation({
  args: {
    tournamentId: v.id("tournaments"),
    roundId: v.optional(v.id("tournamentRounds")),
  },
  returns: v.id("tournamentRounds"),
  handler: async (ctx, args) => {
    const { tournament } = await requireOrganizerAccess(ctx, args.tournamentId);
    requireTestTournament(tournament);
    const phase = await requireSwissPhase(ctx, args.tournamentId);
    const roundId = args.roundId ?? phase.phaseCurrentRound;
    if (!roundId) {
      throw new Error("Current round not found");
    }

    await generateTestResultsBatch(
      ctx,
      tournament,
      await requireRoundForTournament(ctx, tournament, roundId),
    );
    return roundId;
  },
});

// Returns with the rest of a large round still scheduled. The board shows
// each batch as it lands, and the round cannot complete before the last one.
async function generateTestResultsBatch(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
  round: Doc<"tournamentRounds">,
) {
  const { done } = await generateTestResults(
    ctx,
    tournament,
    round,
    SIMULATED_RESULTS_PER_BATCH,
  );
  if (!done)
    await ctx.scheduler.runAfter(
      0,
      internal.tournaments.testing.continueTestRoundResults,
      { roundId: round._id },
    );
}

export const continueTestRoundResults = internalMutation({
  args: { roundId: v.id("tournamentRounds") },
  returns: v.null(),
  handler: async (ctx, { roundId }) => {
    // The event may have been cancelled, rewound or reset since.
    const round = await ctx.db.get("tournamentRounds", roundId);
    const tournament =
      round && (await ctx.db.get("tournaments", round.tournamentId));
    if (
      round?.roundStatus === "in_progress" &&
      tournament?.lifecycle === "in_progress" &&
      !tournament.pendingCleanup
    )
      await generateTestResultsBatch(ctx, tournament, round);
    return null;
  },
});

export const advanceTestRound = mutation({
  args: { tournamentId: v.id("tournaments") },
  returns: v.object({
    tournamentId: v.id("tournaments"),
    roundId: v.id("tournamentRounds"),
  }),
  handler: async (ctx, args) => {
    const access = await requireOrganizerAccess(ctx, args.tournamentId);
    const { tournament } = access;
    requireTestTournament(tournament);
    const phase = await requireCurrentPhase(ctx, args.tournamentId);
    if (!phase.phaseCurrentRound) {
      throw new Error("Current round not found");
    }
    const round = await requireRound(ctx, phase.phaseCurrentRound);
    await generateTestResults(ctx, tournament, round);

    // The shortcut is the same advance the organizer's board drives —
    // standings, eliminations, timer clear, phase transitions, audit — plus
    // one test policy: stop where the test config's round budget says to
    // (Swiss only; a playoff always plays out its bracket).
    const config = await requireTestConfig(ctx, args.tournamentId);
    const outcome = await advance(ctx, access, {
      completeTournamentAfterRound:
        phase.phaseType === SWISS_FORMAT
          ? Math.min(
              config.roundsToGenerate,
              requireResolvedPhaseTotalRounds(phase),
            )
          : undefined,
    });
    return {
      tournamentId: args.tournamentId,
      roundId:
        outcome.kind === "nextRoundPaired"
          ? outcome.nextRoundId
          : outcome.completedRoundId,
    };
  },
});

export const resetTestTournament = mutation({
  args: { tournamentId: v.id("tournaments") },
  returns: v.id("tournaments"),
  handler: async (ctx, args): Promise<Id<"tournaments">> => {
    const { tournament } = await requireOrganizerAccess(
      ctx,
      args.tournamentId,
      "reset",
    );
    requireTestTournament(tournament);
    // A repeated request joins the reset already in progress.
    if (tournament.pendingCleanup) {
      return args.tournamentId;
    }
    const config = await requireTestConfig(ctx, args.tournamentId);
    await ctx.db.patch("tournaments", args.tournamentId, {
      lifecycle: "setup",
      ...closedRegistration,
      pendingCleanup: { resetConfigId: config._id },
      updatedAt: Date.now(),
    });
    // This clock belongs to the run whose rounds and facts are being
    // purged. It must not generate timer events against a deleted round.
    await reviseProgression(ctx, args.tournamentId, {
      roundTimer: undefined,
      reminderClock: undefined,
    });
    await resetTestTournamentBatch(ctx, {
      configId: config._id,
      tournamentId: args.tournamentId,
      dummyPlayerCount: config.dummyPlayerCount,
      roundsToGenerate: config.roundsToGenerate,
      seed: config.seed,
    });
    return args.tournamentId;
  },
});

export const continueResetTestTournament = internalMutation({
  args: {
    configId: v.id("tournamentTestConfigs"),
    tournamentId: v.id("tournaments"),
    dummyPlayerCount: v.number(),
    roundsToGenerate: v.number(),
    seed: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const tournament = await ctx.db.get("tournaments", args.tournamentId);
    const pending = tournament?.pendingCleanup;
    if (
      !pending ||
      pending === "delete" ||
      pending.resetConfigId !== args.configId
    ) {
      return null;
    }
    await resetTestTournamentBatch(ctx, args);
    return null;
  },
});
