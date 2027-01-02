/// <reference types="vite/client" />

import { afterEach, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  insertLinkedParticipant,
  organizerIdentity,
  playerIdentity,
  rawSeed,
  seedOrganizer,
  seedTournamentWithPlayers,
  patchTournament,
  tournamentState,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

afterEach(() => {
  vi.useRealTimers();
});

// Count whole tables in this isolated fixture. Following surviving match IDs
// would miss orphaned revisions and pairing rows after their parent is gone.
async function countTournamentRows(
  t: ReturnType<typeof createConvexTest>,
  tournamentId: Id<"tournaments">,
) {
  return await t.run(async (ctx) => {
    const phases = await ctx.db.query("tournamentPhases").collect();
    const rounds = await ctx.db.query("tournamentRounds").collect();
    const matches = await ctx.db.query("tournamentMatches").collect();
    const matchPlayers = await ctx.db.query("tournamentMatchPlayers").collect();
    const revisions = await ctx.db.query("matchResultRevisions").collect();
    const standings = await ctx.db.query("roundStandings").collect();
    const registrations = await ctx.db
      .query("tournamentRegistrations")
      .collect();
    const testPlayers = await ctx.db.query("testTournamentPlayers").collect();
    const configs = await ctx.db.query("tournamentTestConfigs").collect();
    // Stored beside the event, and found only through it.
    const details = await ctx.db.query("eventDetails").collect();
    const clocks = await ctx.db.query("tournamentClocks").collect();
    const seats = await ctx.db.query("seatCounts").collect();
    const waitlists = await ctx.db.query("waitlists").collect();
    return {
      tournament: await tournamentState(ctx, tournamentId),
      phases,
      configs,
      registrations,
      testPlayers,
      matches,
      revisions,
      total:
        phases.length +
        rounds.length +
        matches.length +
        matchPlayers.length +
        revisions.length +
        standings.length +
        registrations.length +
        testPlayers.length +
        configs.length +
        details.length +
        clocks.length +
        seats.length +
        waitlists.length,
    };
  });
}

async function createRevisionHistory(
  t: ReturnType<typeof createConvexTest>,
  organizationId: Id<"organizations">,
  revisionsPerMatch: number[],
) {
  const organizer = t.withIdentity(organizerIdentity);
  const tournamentId = await organizer.mutation(
    api.tournaments.testing.createTestTournament,
    {
      organizationId,
      dummyPlayerCount: revisionsPerMatch.length * 2,
      autoStart: true,
    },
  );
  return await recordRevisions(t, tournamentId, revisionsPerMatch);
}

async function recordRevisions(
  t: ReturnType<typeof createConvexTest>,
  tournamentId: Id<"tournaments">,
  revisionsPerMatch: number[],
) {
  const organizer = t.withIdentity(organizerIdentity);
  const round = await organizer.query(api.tournaments.rounds.getCurrentRound, {
    tournamentId,
  });
  const pairings = await organizer.query(
    api.tournaments.rounds.listRoundPairings,
    { roundId: round!._id },
  );
  expect(pairings).toHaveLength(revisionsPerMatch.length);
  for (const [index, { match, players }] of pairings.entries()) {
    for (let i = 0; i < revisionsPerMatch[index]; i++) {
      await organizer.mutation(api.tournaments.rounds.recordMatchResult, {
        matchId: match._id,
        playerOneRegistrationId: players[0].playerId,
        playerTwoRegistrationId: players[1].playerId,
        playerOneGameWins: 2,
        playerTwoGameWins: i % 2,
      });
    }
  }
  return { tournamentId, matchId: pairings[0].match._id };
}

test.each([63, 64, 65, 128, 129])(
  "deleteTournament drains a match with %i result revisions",
  async (count) => {
    vi.useFakeTimers();
    const t = createConvexTest(true);
    const { organizationId } = await seedOrganizer(t);
    const { tournamentId, matchId } = await createRevisionHistory(
      t,
      organizationId,
      [count],
    );
    const before = await countTournamentRows(t, tournamentId);
    expect(before.revisions).toHaveLength(count);

    await t
      .withIdentity(organizerIdentity)
      .mutation(api.tournaments.lifecycle.deleteTournament, { tournamentId });

    const during = await countTournamentRows(t, tournamentId);
    expect(during.revisions).toEqual(before.revisions.slice(64));
    if (count > 64) {
      expect(during.tournament).toMatchObject({
        lifecycle: "cancelled",
        visibility: "private",
      });
      const match = await t.run((ctx) =>
        ctx.db.get("tournamentMatches", matchId),
      );
      expect(match?.currentResultRevisionId).toBe(before.revisions.at(-1)!._id);
    } else {
      expect(during.tournament).toBeNull();
    }

    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const after = await countTournamentRows(t, tournamentId);
    expect(after.tournament).toBeNull();
    expect(after.revisions).toHaveLength(0);
    expect(after.total).toBe(0);
  },
);

test("revision cleanup shares the deletion budget and preserves another event", async () => {
  vi.useFakeTimers();
  const t = createConvexTest(true);
  const { organizationId } = await seedOrganizer(t);
  const other = await createRevisionHistory(t, organizationId, [1]);
  const untouched = await countTournamentRows(t, other.tournamentId);
  const { tournamentId } = await createRevisionHistory(
    t,
    organizationId,
    Array.from({ length: 8 }, () => 64),
  );
  const before = await countTournamentRows(t, tournamentId);

  await t
    .withIdentity(organizerIdentity)
    .mutation(api.tournaments.lifecycle.deleteTournament, { tournamentId });

  // Seven matches cost 67 rows each. Reserving the eighth match and its two
  // seats leaves room for 40 more revisions, with 24 for the next pass.
  const during = await countTournamentRows(t, tournamentId);
  expect(before.total - during.total).toBe(509);
  expect(during.matches).toHaveLength(untouched.matches.length + 1);
  expect(during.revisions).toHaveLength(untouched.revisions.length + 24);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect((await countTournamentRows(t, tournamentId)).tournament).toBeNull();
  expect(await countTournamentRows(t, other.tournamentId)).toEqual(untouched);
});

test("reset keeps the phase reachable until all match revisions are gone", async () => {
  vi.useFakeTimers();
  const t = createConvexTest(true);
  const { organizationId } = await seedOrganizer(t);
  const organizer = t.withIdentity(organizerIdentity);
  const { tournamentId } = await createRevisionHistory(t, organizationId, [65]);
  const replacePhase = () =>
    organizer.mutation(api.tournaments.lifecycle.updateTournamentPhases, {
      tournamentId,
      phases: [
        {
          phaseOrder: 1,
          phaseType: "swiss",
          phaseRoundMode: "fixed",
          phaseTotalRounds: 1,
        },
      ],
    });

  await rawSeed(t, "a run that was published with an opening time", (ctx) =>
    ctx.db.patch("tournaments", tournamentId, {
      registration: "open",
      registrationOpensAt: 1,
    }),
  );
  await organizer.mutation(api.tournaments.testing.resetTestTournament, {
    tournamentId,
  });
  const during = await countTournamentRows(t, tournamentId);
  expect(during.revisions).toHaveLength(1);
  await expect(replacePhase()).rejects.toThrow("reset to finish");
  await expect(
    organizer.mutation(api.tournaments.lifecycle.publishTournament, {
      tournamentId,
    }),
  ).rejects.toThrow("reset to finish");

  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const reset = await countTournamentRows(t, tournamentId);
  expect(reset.tournament).toMatchObject({
    lifecycle: "setup",
    registration: "closed",
  });
  expect(reset.tournament?.registrationOpensAt).toBeUndefined();
  // Replayed rounds must not repeat a standings version from the old run.
  expect(reset.tournament?.standingsRewindRevision).toBe(1);
  expect(reset.phases).toHaveLength(1);
  expect(reset.configs).toHaveLength(1);
  expect(reset.tournament?.confirmedRegistrationCount).toBe(2);
  expect(reset.registrations).toHaveLength(2);
  expect(reset.testPlayers).toHaveLength(2);
  expect(reset.matches).toHaveLength(0);
  expect(reset.revisions).toHaveLength(0);
  await expect(replacePhase()).resolves.toHaveLength(1);
  await organizer.mutation(api.tournaments.lifecycle.deleteTournament, {
    tournamentId,
  });
  expect((await countTournamentRows(t, tournamentId)).total).toBe(0);
});

test("reset refuses organizer writes that the next pass would erase", async () => {
  vi.useFakeTimers();
  const t = createConvexTest(true);
  const { organizationId } = await seedOrganizer(t);
  const organizer = t.withIdentity(organizerIdentity);
  const { tournamentId, matchId } = await createRevisionHistory(
    t,
    organizationId,
    [65, 0],
  );
  await organizer.mutation(api.tournaments.testing.resetTestTournament, {
    tournamentId,
  });
  const during = await countTournamentRows(t, tournamentId);
  const unplayed = during.matches.find((match) => match._id !== matchId)!;
  expect(unplayed.matchStatus).toBe("upcoming");
  await expect(
    organizer.query(api.tournaments.lifecycle.getTournamentSetup, {
      tournamentId,
    }),
  ).resolves.toMatchObject({ tournament: { lifecycle: "setup" } });
  await expect(
    organizer.mutation(api.tournaments.invites.createInviteLink, {
      tournamentId,
    }),
  ).rejects.toThrow("reset to finish");
  await expect(
    organizer.mutation(api.tournaments.timer.setRoundDuration, {
      tournamentId,
      durationMs: 30 * 60_000,
    }),
  ).rejects.toThrow("reset to finish");
  await expect(
    organizer.mutation(api.tournaments.rounds.breakPairing, {
      matchId: unplayed._id,
    }),
  ).rejects.toThrow("reset to finish");
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  await expect(
    organizer.mutation(api.tournaments.invites.createInviteLink, {
      tournamentId,
    }),
  ).resolves.toBeTruthy();
});

test("deletion immediately hides a tournament reached by invite", async () => {
  vi.useFakeTimers();
  const t = createConvexTest(true);
  const { organizationId } = await seedOrganizer(t);
  const organizer = t.withIdentity(organizerIdentity);
  const { tournamentId } = await createRevisionHistory(t, organizationId, [65]);
  const { tournament } = await organizer.query(
    api.tournaments.lifecycle.getTournamentSetup,
    { tournamentId },
  );
  const inviteCode = await organizer.mutation(
    api.tournaments.invites.createInviteLink,
    { tournamentId },
  );
  const resolve = () =>
    t.query(api.tournaments.invites.resolveJoinCode, { code: inviteCode });
  const page = () =>
    t.query(api.tournaments.lifecycle.getPublicTournament, {
      publicCode: tournament.publicCode,
      inviteCode,
    });
  expect(await resolve()).not.toBeNull();
  expect(await page()).not.toBeNull();
  await organizer.mutation(api.tournaments.lifecycle.deleteTournament, {
    tournamentId,
  });
  expect(await resolve()).toBeNull();
  expect(await page()).toBeNull();
  await expect(
    organizer.mutation(api.tournaments.invites.regenerateInviteLink, {
      tournamentId,
    }),
  ).rejects.toThrow("deletion is in progress");
  await t.finishAllScheduledFunctions(vi.runAllTimers);
});

test.each(["reset", "delete"])(
  "guest claims cannot return a seat during %s",
  async (operation) => {
    vi.useFakeTimers();
    const t = createConvexTest(true);
    const { organizationId } = await seedOrganizer(t);
    const organizer = t.withIdentity(organizerIdentity);
    const guest = playerIdentity(1);
    const tournamentId = await organizer.mutation(
      api.tournaments.testing.createTestTournament,
      {
        organizationId,
        dummyPlayerCount: 2,
        playerCapacity: 4,
      },
    );
    await organizer.mutation(api.tournaments.lifecycle.publishTournament, {
      tournamentId,
    });
    const registrationId = await organizer.mutation(
      api.tournaments.registrations.enrollPlayer,
      {
        tournamentId,
        email: guest.email,
      },
    );
    await organizer.mutation(api.tournaments.registrations.continueAsGuest, {
      registrationId,
      displayName: guest.name,
    });
    await organizer.mutation(api.tournaments.registrations.addGuest, {
      tournamentId,
      displayName: "Fourth Player",
    });
    await organizer.mutation(api.tournaments.rounds.startTournament, {
      tournamentId,
    });
    await recordRevisions(t, tournamentId, [65, 0]);

    if (operation === "reset") {
      await organizer.mutation(api.tournaments.testing.resetTestTournament, {
        tournamentId,
      });
    } else {
      await organizer.mutation(api.tournaments.lifecycle.deleteTournament, {
        tournamentId,
      });
    }
    expect(
      await t.run((ctx) =>
        ctx.db.get("tournamentRegistrations", registrationId),
      ),
    ).not.toBeNull();
    await expect(
      t
        .withIdentity(guest)
        .mutation(api.tournaments.registrations.registerSelf, { tournamentId }),
    ).rejects.toThrow("not open for registration");
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(
      await t.run((ctx) =>
        ctx.db.get("tournamentRegistrations", registrationId),
      ),
    ).toBeNull();
  },
);

test("repeated reset and stale work leave one consistent test roster", async () => {
  vi.useFakeTimers();
  const t = createConvexTest(true);
  const { organizationId } = await seedOrganizer(t);
  const organizer = t.withIdentity(organizerIdentity);
  const { tournamentId } = await createRevisionHistory(t, organizationId, [65]);
  await rawSeed(t, "a test event's players never queue", (ctx) =>
    patchTournament(ctx, tournamentId, {
      automaticWaitlist: true,
      lastTicket: 3,
    }),
  );
  await organizer.mutation(api.tournaments.lifecycle.updateTournamentDetails, {
    tournamentId,
    detailsMarkdown: "Doors at ten.",
  });
  const round = await organizer.query(api.tournaments.rounds.getCurrentRound, {
    tournamentId,
  });
  await organizer.mutation(api.tournaments.rounds.publishPairings, {
    roundId: round!._id,
  });
  await organizer.mutation(api.tournaments.timer.startTimer, { tournamentId });
  const played = await countTournamentRows(t, tournamentId);
  const [config] = played.configs;
  const reset = () =>
    organizer.mutation(api.tournaments.testing.resetTestTournament, {
      tournamentId,
    });
  await reset();
  await reset();
  const during = await countTournamentRows(t, tournamentId);
  expect(during.revisions).toHaveLength(1);
  await expect(
    organizer.mutation(api.tournaments.testing.seedTestPlayers, {
      tournamentId,
      count: 2,
    }),
  ).rejects.toThrow("reset to finish");

  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const rebuilt = await countTournamentRows(t, tournamentId);
  // The roster's seats, queue and clock go with it. The details stay, and the
  // revision rises, so nothing confirmed before the reset still applies.
  expect(rebuilt.tournament).toMatchObject({
    confirmedRegistrationCount: 2,
    lastTicket: 0,
    detailsMarkdown: "Doors at ten.",
  });
  expect(played.tournament).toHaveProperty("roundTimer");
  expect(played.tournament).toHaveProperty("reminderClock");
  expect(rebuilt.tournament).not.toHaveProperty("roundTimer");
  expect(rebuilt.tournament).not.toHaveProperty("reminderClock");
  expect(rebuilt.tournament!.progressionRevision).toBeGreaterThan(
    played.tournament!.progressionRevision,
  );
  expect(rebuilt.registrations).toHaveLength(2);
  expect(rebuilt.testPlayers).toHaveLength(2);
  expect(rebuilt.revisions).toHaveLength(0);
  await t.mutation(internal.tournaments.testing.continueResetTestTournament, {
    tournamentId,
    configId: config._id,
    dummyPlayerCount: config.dummyPlayerCount,
    roundsToGenerate: config.roundsToGenerate,
    seed: config.seed,
  });
  expect(await countTournamentRows(t, tournamentId)).toEqual(rebuilt);
});

test("cancellation waits for reset before archiving the rebuilt roster", async () => {
  vi.useFakeTimers();
  const t = createConvexTest(true);
  const { organizationId } = await seedOrganizer(t);
  const organizer = t.withIdentity(organizerIdentity);
  const { tournamentId } = await createRevisionHistory(
    t,
    organizationId,
    [129],
  );
  const round = await organizer.query(api.tournaments.rounds.getCurrentRound, {
    tournamentId,
  });
  await organizer.mutation(api.tournaments.rounds.publishPairings, {
    roundId: round!._id,
  });
  await organizer.mutation(api.tournaments.timer.startTimer, { tournamentId });
  const cancel = () =>
    organizer.mutation(api.tournaments.lifecycle.cancelTournament, {
      tournamentId,
    });
  await organizer.mutation(api.tournaments.testing.resetTestTournament, {
    tournamentId,
  });
  expect(
    (await t.run((ctx) => tournamentState(ctx, tournamentId)))?.roundTimer,
  ).toBeUndefined();
  await expect(cancel()).rejects.toThrow("reset to finish");
  await t.finishAllScheduledFunctions(vi.runAllTimers);

  await cancel();
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const after = await countTournamentRows(t, tournamentId);
  expect(after.tournament?.lifecycle).toBe("cancelled");
  expect(after.registrations.map((row) => row.tournamentEnded)).toEqual([
    true,
    true,
  ]);
  const events = await t.run((ctx) =>
    ctx.db
      .query("domainEvents")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", tournamentId))
      .take(10),
  );
  expect(events.map((e) => e.fact.kind)).toEqual(["tournament_cancelled"]);
  const audit = await t.run((ctx) =>
    ctx.db.query("tournamentAuditEvents").unique(),
  );
  expect(audit?.event.type).toBe("tournament_cancelled");
});

test("deletion supersedes a scheduled test reset", async () => {
  vi.useFakeTimers();
  const t = createConvexTest(true);
  const { organizationId } = await seedOrganizer(t);
  const organizer = t.withIdentity(organizerIdentity);
  const { tournamentId } = await createRevisionHistory(
    t,
    organizationId,
    [129],
  );
  await organizer.mutation(api.tournaments.testing.resetTestTournament, {
    tournamentId,
  });
  await organizer.mutation(api.tournaments.lifecycle.deleteTournament, {
    tournamentId,
  });
  const during = await countTournamentRows(t, tournamentId);
  await expect(
    organizer.mutation(api.tournaments.testing.resetTestTournament, {
      tournamentId,
    }),
  ).rejects.toThrow("deletion is in progress");
  expect(during.revisions).toHaveLength(1);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const after = await countTournamentRows(t, tournamentId);
  expect(after.tournament).toBeNull();
  expect(after.total).toBe(0);
});

test("deleteTournament removes a small event and all child rows in one transaction", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const authed = t.withIdentity(organizerIdentity);

  const tournamentId = await authed.mutation(
    api.tournaments.testing.createTestTournament,
    {
      organizationId,
      name: "Small Delete Check",
      dummyPlayerCount: 4,
      roundsToGenerate: 2,
      seed: 11,
      autoStart: true,
    },
  );
  await authed.mutation(api.tournaments.lifecycle.updateTournamentDetails, {
    tournamentId,
    detailsMarkdown: "Doors at ten.",
  });
  await rawSeed(t, "a test event has no automatic waitlist", (ctx) =>
    patchTournament(ctx, tournamentId, { lastTicket: 1 }),
  );

  const before = await countTournamentRows(t, tournamentId);
  expect(before.tournament).not.toBeNull();
  expect(before.total).toBeGreaterThan(0);

  await authed.mutation(api.tournaments.lifecycle.deleteTournament, {
    tournamentId,
  });

  // Small enough to clear inline: the tournament row is gone without any
  // scheduled continuation running.
  const after = await countTournamentRows(t, tournamentId);
  expect(after.tournament).toBeNull();
  expect(after.total).toBe(0);
});

test("deleteTournament drains a large in-progress event via scheduled batches", async () => {
  vi.useFakeTimers();
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const authed = t.withIdentity(organizerIdentity);

  const tournamentId = await authed.mutation(
    api.tournaments.testing.createTestTournament,
    {
      organizationId,
      name: "Large Delete Check",
      dummyPlayerCount: 128,
      roundsToGenerate: 3,
      seed: 22,
      autoStart: true,
    },
  );
  // Complete round 1 and pair round 2 so the event exceeds a single deletion
  // batch (matches, match players, and standings across two rounds).
  await authed.mutation(api.tournaments.testing.advanceTestRound, {
    tournamentId,
  });

  const before = await countTournamentRows(t, tournamentId);
  expect(before.total).toBeGreaterThan(512);

  await authed.mutation(api.tournaments.lifecycle.deleteTournament, {
    tournamentId,
  });

  // The first batch cannot finish, so the tournament row survives — hidden and
  // cancelled — until the scheduled continuations drain the rest.
  const during = await countTournamentRows(t, tournamentId);
  expect(during.tournament?.lifecycle).toBe("cancelled");
  expect(during.tournament?.visibility).toBe("private");

  await t.finishAllScheduledFunctions(vi.runAllTimers);

  const after = await countTournamentRows(t, tournamentId);
  expect(after.tournament).toBeNull();
  expect(after.total).toBe(0);
  // Synthetic test users are removed alongside their test player rows; only
  // the organizer remains.
  const users = await t.run(
    async (ctx) => await ctx.db.query("users").collect(),
  );
  expect(users).toHaveLength(1);
});

test("deleteTournament rejects callers without organizer access", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const authed = t.withIdentity(organizerIdentity);

  const tournamentId = await authed.mutation(
    api.tournaments.testing.createTestTournament,
    { organizationId, name: "Guarded Event", dummyPlayerCount: 4 },
  );

  const stranger = t.withIdentity({
    issuer: "https://convex.test",
    subject: "stranger",
    tokenIdentifier: "https://convex.test|stranger",
    email: "stranger@example.test",
    name: "Stranger",
  });
  await t.run(async (ctx) => {
    await ctx.db.insert("users", {
      tokenIdentifier: "https://convex.test|stranger",
      publicCode: 2,
      email: "stranger@example.test",
      name: "Stranger",
      updatedAt: Date.now(),
    });
  });

  await expect(
    stranger.mutation(api.tournaments.lifecycle.deleteTournament, {
      tournamentId,
    }),
  ).rejects.toThrow("Unauthorized");
  const rows = await countTournamentRows(t, tournamentId);
  expect(rows.tournament).not.toBeNull();
});

test("deleteTournament removes an unpublished event with no entries", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const authed = t.withIdentity(organizerIdentity);

  const tournamentId = await authed.mutation(
    api.tournaments.lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name: "Draft Delete Check",
      startDate: Date.now(),
      playerCapacity: 16,
      format: "standard",
      phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 3 }],
    },
  );

  await authed.mutation(api.tournaments.lifecycle.deleteTournament, {
    tournamentId,
  });

  const after = await countTournamentRows(t, tournamentId);
  expect(after.tournament).toBeNull();
  expect(after.total).toBe(0);
});

test("deleteTournament refuses a published event and keeps its players' history", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Published Delete Check",
    playerCount: 4,
  });
  const authed = t.withIdentity(organizerIdentity);

  await expect(
    authed.mutation(api.tournaments.lifecycle.deleteTournament, {
      tournamentId,
    }),
  ).rejects.toThrow("cancel it instead");

  const rows = await countTournamentRows(t, tournamentId);
  expect(rows.tournament?.lifecycle).toBe("upcoming");
  expect(rows.total).toBeGreaterThan(0);

  // Cancellation is the sanctioned exit: it ends the event and keeps every
  // row, and the cancelled event still cannot be deleted afterwards.
  await authed.mutation(api.tournaments.lifecycle.cancelTournament, {
    tournamentId,
  });
  await expect(
    authed.mutation(api.tournaments.lifecycle.deleteTournament, {
      tournamentId,
    }),
  ).rejects.toThrow("has ended");
  const cancelled = await countTournamentRows(t, tournamentId);
  expect(cancelled.tournament?.lifecycle).toBe("cancelled");
  expect(cancelled.total).toBe(rows.total);
});

test("deleteTournament refuses a completed event", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Completed Delete Check",
    playerCount: 4,
    phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 1 }],
  });
  const authed = t.withIdentity(organizerIdentity);
  await rawSeed(
    t,
    "completion is reached by playing out every round; the gate only reads the lifecycle",
    async (ctx) => {
      await ctx.db.patch("tournaments", tournamentId, {
        lifecycle: "completed",
        updatedAt: Date.now(),
      });
    },
  );

  await expect(
    authed.mutation(api.tournaments.lifecycle.deleteTournament, {
      tournamentId,
    }),
  ).rejects.toThrow("has ended");
  const rows = await countTournamentRows(t, tournamentId);
  expect(rows.tournament?.lifecycle).toBe("completed");
});

test("deleteTournament refuses an unpublished event that already has an entry", async () => {
  const t = createConvexTest();
  const { organizationId, userId } = await seedOrganizer(t);
  const authed = t.withIdentity(organizerIdentity);

  const tournamentId = await authed.mutation(
    api.tournaments.lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name: "Entered Draft Delete Check",
      startDate: Date.now(),
      playerCapacity: 16,
      format: "standard",
      phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 3 }],
    },
  );
  await rawSeed(
    t,
    "registerSelf refuses an unpublished event; the roster check must hold on its own if a future seam enrols before publication",
    async (ctx) => {
      const tournament = await ctx.db.get("tournaments", tournamentId);
      if (!tournament) {
        throw new Error("Tournament missing");
      }
      const participantId = await insertLinkedParticipant(ctx, userId);
      const now = Date.now();
      await ctx.db.insert("tournamentRegistrations", {
        tournamentId,
        participantId,
        tournamentStartDate: tournament.startDate,
        entryStatus: "confirmed",
        createdAt: now,
        tiebreakRandom: 1,
        updatedAt: now,
      });
    },
  );

  await expect(
    authed.mutation(api.tournaments.lifecycle.deleteTournament, {
      tournamentId,
    }),
  ).rejects.toThrow("enrolled players cannot be deleted");
  const rows = await countTournamentRows(t, tournamentId);
  expect(rows.tournament).not.toBeNull();
});

test("cancelTournament cancels live events but rejects completed and cancelled ones", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const authed = t.withIdentity(organizerIdentity);

  const tournamentId = await authed.mutation(
    api.tournaments.testing.createTestTournament,
    {
      organizationId,
      name: "Cancel Guard Check",
      dummyPlayerCount: 4,
      roundsToGenerate: 1,
      seed: 33,
      autoStart: true,
    },
  );

  await authed.mutation(api.tournaments.lifecycle.cancelTournament, {
    tournamentId,
  });
  const setup = await authed.query(
    api.tournaments.lifecycle.getTournamentSetup,
    {
      tournamentId,
    },
  );
  expect(setup.tournament.lifecycle).toBe("cancelled");

  await expect(
    authed.mutation(api.tournaments.lifecycle.cancelTournament, {
      tournamentId,
    }),
  ).rejects.toThrow("already cancelled");

  const completedId = await authed.mutation(
    api.tournaments.testing.createTestTournament,
    {
      organizationId,
      name: "Completed Cancel Check",
      dummyPlayerCount: 4,
      roundsToGenerate: 1,
      seed: 44,
      autoStart: true,
    },
  );
  await authed.mutation(api.tournaments.testing.advanceTestRound, {
    tournamentId: completedId,
  });
  const completedSetup = await authed.query(
    api.tournaments.lifecycle.getTournamentSetup,
    { tournamentId: completedId },
  );
  expect(completedSetup.tournament.lifecycle).toBe("completed");

  await expect(
    authed.mutation(api.tournaments.lifecycle.cancelTournament, {
      tournamentId: completedId,
    }),
  ).rejects.toThrow("cannot be cancelled");
});
