/// <reference types="vite/client" />

// A drop during the player's own unfinished match concedes it immediately:
// the opponent wins the structure's required game wins to zero as an Awarded
// Result, recorded as a "concession" revision attributed to whoever recorded
// the drop. Finished matches, byes, and between-round drops are untouched,
// and the automatic concession never blocks a rewind. See CONTEXT.md "Drop",
// "Concession", and "Rewind".
import type { TestConvex } from "convex-test";
import { expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  participationCounts,
  setRegistrationState,
} from "./model/participation";
import schema from "./schema";
import {
  organizerReinstate,
  organizerDrop,
  matchForPlayer,
  opponentNumber,
  organizerIdentity,
  playerIdentity,
  playOutCurrentRound,
  seedTournamentWithPlayers,
  reviewAndDrop,
  reviewOrganizerDrop,
  reviewReinstatement,
  tournamentState,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

test("a mid-round self-drop concedes the unfinished match to the opponent", async () => {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedStartedTournament(t, 4);
  const match = await matchForPlayer(t, tournamentId, 1, registrationIds[0]);
  const opponent = await opponentNumber(
    t,
    match._id,
    registrationIds[0],
    registrationIds,
  );

  await reviewAndDrop(t.withIdentity(playerIdentity(1)), tournamentId);

  const stored = await matchState(t, match._id);
  expect(stored.match?.matchStatus).toBe("completed");
  expect(stored.match?.currentResultKind).toBe("concession");
  // System-awarded, not a self-report awaiting anything.
  expect(stored.match?.reportedByRegistrationId).toBeUndefined();
  expect(stored.revisions).toHaveLength(1);
  expect(stored.match?.currentResultRevisionId).toBe(stored.revisions[0]._id);
  expect(stored.revisions[0].kind).toBe("concession");
  expect(stored.revisions[0].actorRole).toBe("player");

  // Required game wins to zero (best of 3 → 2–0), both on the revision lines
  // and the denormalized rows standings read.
  const concederLine = stored.revisions[0].lines.find(
    (line) => line.registrationId === registrationIds[0],
  );
  const winnerLine = stored.revisions[0].lines.find(
    (line) => line.registrationId !== registrationIds[0],
  );
  expect(concederLine).toMatchObject({
    outcome: "loss",
    matchPointsEarned: 0,
    gameWins: 0,
    gameLosses: 2,
    gameDraws: 0,
  });
  expect(winnerLine).toMatchObject({
    outcome: "win",
    matchPointsEarned: 3,
    gameWins: 2,
    gameLosses: 0,
    gameDraws: 0,
  });
  const concederRow = stored.players.find(
    (player) => player.playerId === registrationIds[0],
  );
  const winnerRow = stored.players.find(
    (player) => player.playerId !== registrationIds[0],
  );
  expect(concederRow).toMatchObject({
    matchPointsEarned: 0,
    gameWins: 0,
    gameLosses: 2,
    gameDraws: 0,
  });
  expect(winnerRow).toMatchObject({
    matchPointsEarned: 3,
    gameWins: 2,
    gameLosses: 0,
    gameDraws: 0,
  });

  const conceded = await auditEventsOfType(t, tournamentId, "match_conceded");
  expect(conceded).toHaveLength(1);
  expect(conceded[0].actorRole).toBe("player");
  if (conceded[0].event.type !== "match_conceded") {
    throw new Error("Expected a match_conceded event");
  }
  expect(conceded[0].event.player.registrationId).toBe(registrationIds[0]);
  expect(conceded[0].event.matchId).toBe(match._id);

  // Both players' match cards see concession provenance, not an organizer
  // entry: the query exposes the result kind alongside the (cleared)
  // reporter.
  for (const viewer of [1, opponent]) {
    const view = await t
      .withIdentity(playerIdentity(viewer))
      .query(api.tournaments.player.getMyCurrentMatch, { tournamentId });
    if (view.kind !== "match") {
      throw new Error("Expected the concluded match to still be visible");
    }
    expect(view.match.currentResultKind).toBe("concession");
    expect(view.match.reportedByRegistrationId).toBeNull();
    // The stored outcome distinguishes the conceding side even though the
    // concession's awarded game counts alone could (0–0 double loss aside)
    // also be compared — clients read this, never the counts.
    expect(view.me.outcome).toBe(viewer === 1 ? "loss" : "win");
  }

  // The awarded result stands against player re-reports...
  await expect(
    t
      .withIdentity(playerIdentity(opponent))
      .mutation(api.tournaments.player.reportMyMatchResult, {
        matchId: match._id,
        myGameWins: 2,
        opponentGameWins: 1,
      }),
  ).rejects.toThrow("Match already has a result");

  // ...but an organizer override still fixes a match that actually finished
  // before the drop, preserving the concession it replaced.
  await t
    .withIdentity(organizerIdentity)
    .mutation(api.tournaments.rounds.recordMatchResult, {
      matchId: match._id,
      playerOneRegistrationId: registrationIds[0],
      playerTwoRegistrationId: registrationIds[opponent - 1],
      playerOneGameWins: 2,
      playerTwoGameWins: 1,
    });
  const overridden = await matchState(t, match._id);
  expect(overridden.revisions).toHaveLength(2);
  expect(overridden.match?.currentResultKind).toBe("played");
  const recorded = await auditEventsOfType(
    t,
    tournamentId,
    "match_result_recorded",
  );
  if (recorded[0].event.type !== "match_result_recorded") {
    throw new Error("Expected a match_result_recorded event");
  }
  expect(recorded[0].event.previousResult).not.toBeNull();
});

test("an organizer mid-round drop concedes with the organizer as actor", async () => {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedStartedTournament(t, 4);
  const match = await matchForPlayer(t, tournamentId, 1, registrationIds[1]);

  await organizerDrop(t.withIdentity(organizerIdentity), registrationIds[1]);

  const stored = await matchState(t, match._id);
  expect(stored.match?.currentResultKind).toBe("concession");
  expect(stored.revisions).toHaveLength(1);
  expect(stored.revisions[0].actorRole).toBe("organizer");
  const conceded = await auditEventsOfType(t, tournamentId, "match_conceded");
  expect(conceded).toHaveLength(1);
  expect(conceded[0].actorRole).toBe("organizer");
  expect(conceded[0].actorName).toBe("Organizer");
  if (conceded[0].event.type !== "match_conceded") {
    throw new Error("Expected a match_conceded event");
  }
  expect(conceded[0].event.player.registrationId).toBe(registrationIds[1]);
});

test("a drop leaves a finished match's result alone", async () => {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedStartedTournament(t, 4);
  const match = await matchForPlayer(t, tournamentId, 1, registrationIds[0]);

  await t
    .withIdentity(playerIdentity(1))
    .mutation(api.tournaments.player.reportMyMatchResult, {
      matchId: match._id,
      myGameWins: 2,
      opponentGameWins: 1,
    });
  await reviewAndDrop(t.withIdentity(playerIdentity(1)), tournamentId);

  const stored = await matchState(t, match._id);
  expect(stored.revisions).toHaveLength(1);
  expect(stored.revisions[0].kind).toBe("played");
  expect(stored.match?.currentResultKind).toBe("played");
  expect(await auditEventsOfType(t, tournamentId, "match_conceded")).toEqual(
    [],
  );
});

test("bye-round and between-round drops concede nothing", async () => {
  const t = createConvexTest();
  // Five players: the lowest seed (player 5) takes the round-one bye.
  const { tournamentId, registrationIds } = await seedStartedTournament(t, 5);

  // The bye is already an awarded result; dropping its holder changes nothing.
  const byeMatch = await matchForPlayer(t, tournamentId, 1, registrationIds[4]);
  await reviewAndDrop(t.withIdentity(playerIdentity(5)), tournamentId);
  const byeState = await matchState(t, byeMatch._id);
  expect(byeState.revisions).toHaveLength(1);
  expect(byeState.revisions[0].kind).toBe("bye");
  expect(byeState.match?.currentResultKind).toBe("bye");

  // Report both real matches and complete the round; a drop between rounds
  // has no open match to concede.
  const reported = new Set<string>();
  for (const number of [1, 2, 3, 4]) {
    const registrationId = registrationIds[number - 1];
    const match = await matchForPlayer(t, tournamentId, 1, registrationId);
    if (reported.has(match._id)) {
      continue;
    }
    reported.add(match._id);
    await t
      .withIdentity(playerIdentity(number))
      .mutation(api.tournaments.player.reportMyMatchResult, {
        matchId: match._id,
        myGameWins: 2,
        opponentGameWins: 0,
      });
  }
  const round = await t
    .withIdentity(organizerIdentity)
    .query(api.tournaments.rounds.getCurrentRound, { tournamentId });
  await t
    .withIdentity(organizerIdentity)
    .mutation(api.tournaments.rounds.completeRound, { roundId: round!._id });
  await reviewAndDrop(t.withIdentity(playerIdentity(1)), tournamentId);

  expect(await auditEventsOfType(t, tournamentId, "match_conceded")).toEqual(
    [],
  );
});

test("a drop concession does not block rewinding the round", async () => {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedStartedTournament(t, 4);
  const match = await matchForPlayer(t, tournamentId, 1, registrationIds[0]);

  await reviewAndDrop(t.withIdentity(playerIdentity(1)), tournamentId);
  expect((await matchState(t, match._id)).revisions).toHaveLength(1);

  // The concession is automatic — the drop behind it survives the rewind, so
  // the round still counts as untouched.
  await t
    .withIdentity(organizerIdentity)
    .mutation(api.tournaments.rounds.rewindLatestRound, { tournamentId });

  const after = await t.run(async (ctx) => ({
    tournament: await ctx.db.get("tournaments", tournamentId),
    match: await ctx.db.get("tournamentMatches", match._id),
    revisions: await ctx.db
      .query("matchResultRevisions")
      .withIndex("by_tournamentMatchId", (q) =>
        q.eq("tournamentMatchId", match._id),
      )
      .collect(),
    registration: await ctx.db.get(
      "tournamentRegistrations",
      registrationIds[0],
    ),
  }));
  // Round one rewinds back to registration; the un-paired match and its
  // concession revision are gone, but the drop itself stands.
  expect(after.tournament?.lifecycle).toBe("upcoming");
  expect(after.match).toBeNull();
  expect(after.revisions).toEqual([]);
  expect(after.registration?.participationStatus).toBe("dropped");
});

test("best-of-1 concessions award one game and a second drop concedes nothing", async () => {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedStartedTournament(t, 4, [
    { phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 3, bestOf: 1 },
  ]);
  const match = await matchForPlayer(t, tournamentId, 1, registrationIds[0]);
  const opponent = await opponentNumber(
    t,
    match._id,
    registrationIds[0],
    registrationIds,
  );

  await reviewAndDrop(t.withIdentity(playerIdentity(1)), tournamentId);
  // The opponent's own later drop finds the match already resolved.
  await reviewAndDrop(t.withIdentity(playerIdentity(opponent)), tournamentId);

  const stored = await matchState(t, match._id);
  expect(stored.revisions).toHaveLength(1);
  const winnerLine = stored.revisions[0].lines.find(
    (line) => line.registrationId !== registrationIds[0],
  );
  expect(winnerLine).toMatchObject({ outcome: "win", gameWins: 1 });
  expect(
    await auditEventsOfType(t, tournamentId, "match_conceded"),
  ).toHaveLength(1);
});

test("the player view and the staff drop review follow the same concession rule", async () => {
  const t = createConvexTest();
  // Five players: the lowest seed (player 5) takes the round-one bye.
  const { tournamentId, registrationIds } = await seedStartedTournament(t, 5);

  // A paired player with an unfinished match would concede it.
  const paired = await t
    .withIdentity(playerIdentity(1))
    .query(api.tournaments.player.getMyCurrentMatch, { tournamentId });
  if (paired.kind !== "match") {
    throw new Error("Expected a visible match");
  }
  expect(paired.dropWouldConcede).toBe(true);
  // Swiss serves the draw rule with the match so entry controls can gate
  // on it (brackets send false; see model/phases.ts phaseAllowsMatchDraws).
  expect(paired.match.allowDraws).toBe(true);

  // The bye holder's result is already awarded — nothing to concede.
  const byeView = await t
    .withIdentity(playerIdentity(5))
    .query(api.tournaments.player.getMyCurrentMatch, { tournamentId });
  if (byeView.kind !== "match") {
    throw new Error("Expected the bye to be visible");
  }
  expect(byeView.me.isBye).toBe(true);
  expect(byeView.dropWouldConcede).toBe(false);

  // Reporting the match clears the fact for both seats.
  const match = await matchForPlayer(t, tournamentId, 1, registrationIds[0]);
  await t
    .withIdentity(playerIdentity(1))
    .mutation(api.tournaments.player.reportMyMatchResult, {
      matchId: match._id,
      myGameWins: 2,
      opponentGameWins: 0,
    });
  const reported = await t
    .withIdentity(playerIdentity(1))
    .query(api.tournaments.player.getMyCurrentMatch, { tournamentId });
  if (reported.kind !== "match") {
    throw new Error("Expected the reported match to stay visible");
  }
  expect(reported.dropWouldConcede).toBe(false);

  // Staff learn the same fact from the review of one selected player. The
  // roster row itself does not change when a result is reported.
  const roster = await t
    .withIdentity(organizerIdentity)
    .query(api.tournaments.registrations.listRegistrationPage, {
      tournamentId,
      paginationOpts: { numItems: 10, cursor: null },
    });
  const rowFor = (registrationId: Id<"tournamentRegistrations">) =>
    roster.page.find((row) => row.registration._id === registrationId);
  const reviewDrop = (
    registrationId: Id<"tournamentRegistrations">,
    viewer = t.withIdentity(organizerIdentity),
  ) =>
    viewer.query(api.tournaments.registrations.getDropReview, {
      registrationId,
      expectedDropToken: rowFor(registrationId)!.dropToken!,
    });
  const concedes = await Promise.all(
    registrationIds.map(async (id) => (await reviewDrop(id))?.concedes),
  );
  expect(concedes[0]).toBe(false);
  expect(concedes[4]).toBe(false);
  // The one unreported two-player match still has both seats at risk.
  expect(concedes.filter(Boolean)).toHaveLength(2);
  const playing = registrationIds[concedes.indexOf(true)];
  await expect(
    reviewDrop(playing, t.withIdentity(playerIdentity(1))),
  ).rejects.toThrow("Unauthorized");

  // The roster token opens the review but cannot confirm a concession that
  // staff have not seen.
  const { dropToken } = rowFor(playing)!;
  await expect(
    t
      .withIdentity(organizerIdentity)
      .mutation(api.tournaments.registrations.dropRegistration, {
        registrationId: playing,
        expectedDropToken: dropToken!,
      }),
  ).rejects.toThrow("changed");
  await organizerDrop(t.withIdentity(organizerIdentity), playing);
  // The entry staff opened is gone, so the old token no longer loads.
  expect(await reviewDrop(playing)).toBeNull();
});

test("a drop concedes the unpublished pairing, and the view warns first", async () => {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedStartedTournament(
    t,
    4,
    undefined,
    { autoPublishPairings: false },
  );

  // Pairings exist but are not visible: the player sees no match, yet the
  // fact still crosses the seam so the drop dialog can warn.
  const pending = await t
    .withIdentity(playerIdentity(1))
    .query(api.tournaments.player.getMyCurrentMatch, { tournamentId });
  if (pending.kind !== "pairings_pending") {
    throw new Error("Expected pairings to be pending");
  }
  expect(pending.dropWouldConcede).toBe(true);

  // The warning is honest: the drop does concede the unseen match.
  const match = await matchForPlayer(t, tournamentId, 1, registrationIds[0]);
  await reviewAndDrop(t.withIdentity(playerIdentity(1)), tournamentId);
  const stored = await matchState(t, match._id);
  expect(stored.match?.matchStatus).toBe("completed");
  expect(stored.match?.currentResultKind).toBe("concession");

  // The conceded match is settled: the opponent's own drop now has nothing
  // to concede, and their pending view says so.
  const opponent = await opponentNumber(
    t,
    match._id,
    registrationIds[0],
    registrationIds,
  );
  const opponentView = await t
    .withIdentity(playerIdentity(opponent))
    .query(api.tournaments.player.getMyCurrentMatch, { tournamentId });
  if (opponentView.kind !== "pairings_pending") {
    throw new Error("Expected the opponent's pairings to be pending");
  }
  expect(opponentView.dropWouldConcede).toBe(false);
});

test("an eliminated player cannot self-drop, but the organizer can drop them", async () => {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedStartedTournament(t, 4);
  const organizer = t.withIdentity(organizerIdentity);
  const beforeElimination = await reviewOrganizerDrop(
    organizer,
    registrationIds[0],
  );
  // Stamp the elimination directly; producing one through a cut or bracket
  // loss is covered in tournaments.convex.spec.ts, and this test is about
  // who may drop the player afterwards.
  const match = await matchForPlayer(t, tournamentId, 1, registrationIds[0]);
  await t.run(async (ctx) => {
    await setRegistrationState(ctx, registrationIds[0], {
      entryStatus: "confirmed",
      participationStatus: "eliminated",
      eliminatedByRoundId: match.tournamentRoundId,
    });
  });

  // Self-drop is active-only: an eliminated player's record is frozen and
  // there is nothing left for them to leave.
  await expect(
    t
      .withIdentity(playerIdentity(1))
      .mutation(api.tournaments.player.dropSelf, {
        tournamentId,
        expectedDropToken: "invalid",
      }),
  ).rejects.toThrow("Active registration not found");

  // The organizer can still record the departure, and the elimination stamp
  // survives the drop, so reinstating returns the player to eliminated —
  // never to active play.
  await expect(
    organizer.mutation(
      api.tournaments.registrations.dropRegistration,
      beforeElimination,
    ),
  ).rejects.toThrow("changed");
  await organizerDrop(organizer, registrationIds[0]);
  expect(
    await t.run(async (ctx) =>
      ctx.db.get("tournamentRegistrations", registrationIds[0]),
    ),
  ).toMatchObject({
    participationStatus: "dropped",
    eliminatedByRoundId: match.tournamentRoundId,
  });
  await organizerReinstate(organizer, registrationIds[0]);
  expect(
    await t.run(async (ctx) =>
      ctx.db.get("tournamentRegistrations", registrationIds[0]),
    ),
  ).toMatchObject({
    participationStatus: "eliminated",
    eliminatedByRoundId: match.tournamentRoundId,
  });
});

async function seedStartedTournament(
  t: TestConvex<typeof schema>,
  playerCount: number,
  phases?: {
    phaseOrder: number;
    phaseRoundMode: "fixed" | "dynamic";
    phaseTotalRounds?: number;
    bestOf?: 1 | 3 | 5;
  }[],
  options: { autoPublishPairings?: boolean } = {},
) {
  const seeded = await seedTournamentWithPlayers(t, {
    name: "Drop Concession Event",
    playerCount,
    phases,
    autoPublishPairings: options.autoPublishPairings ?? true,
    // Descending so equal records rank in player-number order, keeping the
    // round-one bye on the highest player number.
    tiebreak: "descending",
  });
  await t
    .withIdentity(organizerIdentity)
    .mutation(api.tournaments.rounds.startTournament, {
      tournamentId: seeded.tournamentId,
    });
  return seeded;
}

// The match document, its player rows, and its full revision history.
async function matchState(
  t: TestConvex<typeof schema>,
  matchId: Id<"tournamentMatches">,
) {
  return await t.run(async (ctx) => ({
    match: await ctx.db.get("tournamentMatches", matchId),
    players: await ctx.db
      .query("tournamentMatchPlayers")
      .withIndex("by_tournamentMatchId_and_playerId", (q) =>
        q.eq("tournamentMatchId", matchId),
      )
      .take(2),
    revisions: await ctx.db
      .query("matchResultRevisions")
      .withIndex("by_tournamentMatchId", (q) =>
        q.eq("tournamentMatchId", matchId),
      )
      .collect(),
  }));
}

async function auditEventsOfType(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
  type: string,
) {
  const page = await t
    .withIdentity(organizerIdentity)
    .query(api.tournaments.auditLog.listAuditEvents, {
      tournamentId,
      paginationOpts: { numItems: 100, cursor: null },
    });
  return page.page.filter((row) => row.event.type === type);
}

test("organizer confirmation cannot change players or cross start and rewind", async () => {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Organizer review",
    playerCount: 4,
    autoPublishPairings: false,
  });
  const staff = t.withIdentity(organizerIdentity);
  const drop = api.tournaments.registrations.dropRegistration;
  const cancel = await reviewOrganizerDrop(staff, registrationIds[0]);
  await expect(
    staff.mutation(drop, { ...cancel, registrationId: registrationIds[1] }),
  ).rejects.toThrow("changed");

  await staff.mutation(api.tournaments.rounds.startTournament, {
    tournamentId,
  });
  await expect(staff.mutation(drop, cancel)).rejects.toThrow("changed");
  const match = await matchForPlayer(t, tournamentId, 1, registrationIds[0]);
  expect((await matchState(t, match._id)).revisions).toHaveLength(0);

  const competitive = await reviewOrganizerDrop(staff, registrationIds[0]);
  await staff.mutation(api.tournaments.rounds.rewindLatestRound, {
    tournamentId,
  });
  await expect(staff.mutation(drop, competitive)).rejects.toThrow("changed");
  expect(
    await auditEventsOfType(t, tournamentId, "registration_cancelled"),
  ).toHaveLength(0);
  expect(
    await auditEventsOfType(t, tournamentId, "player_dropped"),
  ).toHaveLength(0);
  await organizerDrop(staff, registrationIds[0]);
  await expect(staff.mutation(drop, cancel)).rejects.toThrow(
    "cannot be dropped",
  );
  expect(
    await auditEventsOfType(t, tournamentId, "registration_cancelled"),
  ).toHaveLength(1);
});

test("a held pairing replacement invalidates a review even with the same warning", async () => {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedStartedTournament(
    t,
    4,
    undefined,
    { autoPublishPairings: false },
  );
  const organizer = t.withIdentity(organizerIdentity);
  const me = t.withIdentity(playerIdentity(1));
  const match = await matchForPlayer(t, tournamentId, 1, registrationIds[0]);
  const pairedReview = await reviewOrganizerDrop(organizer, registrationIds[0]);
  const old = await me.query(api.tournaments.player.getMyCurrentMatch, {
    tournamentId,
  });
  expect(old).toMatchObject({
    kind: "pairings_pending",
    dropWouldConcede: true,
  });
  expect(old).not.toHaveProperty("match");
  expect(old).not.toHaveProperty("opponent");
  expect(JSON.stringify(old)).not.toContain(match._id);
  const before = { tournamentId, expectedDropToken: old.dropToken! };
  await expect(
    t
      .withIdentity(playerIdentity(2))
      .mutation(api.tournaments.player.dropSelf, before),
  ).rejects.toThrow("event changed");
  const unregistered = t.withIdentity(playerIdentity(9));
  await unregistered.mutation(api.users.upsertMe, {});
  await expect(
    unregistered.mutation(api.tournaments.player.dropSelf, before),
  ).rejects.toThrow("Active registration not found");
  const other = await opponentNumber(
    t,
    match._id,
    registrationIds[0],
    registrationIds,
  );
  const roundId = await organizer.mutation(
    api.tournaments.rounds.breakPairing,
    { matchId: match._id },
  );
  const unpairedReview = await reviewOrganizerDrop(
    organizer,
    registrationIds[0],
  );
  const newMatch = await organizer.mutation(
    api.tournaments.rounds.pairPlayers,
    {
      roundId,
      playerOneRegistrationId: registrationIds[0],
      playerTwoRegistrationId: registrationIds[other - 1],
    },
  );
  // Neither a different concession nor a newly added one was authorized.
  for (const review of [pairedReview, unpairedReview]) {
    await expect(
      organizer.mutation(
        api.tournaments.registrations.dropRegistration,
        review,
      ),
    ).rejects.toThrow("changed");
  }
  const next = await me.query(api.tournaments.player.getMyCurrentMatch, {
    tournamentId,
  });
  expect(next).toMatchObject({
    kind: "pairings_pending",
    dropWouldConcede: true,
  });
  await expect(
    me.mutation(api.tournaments.player.dropSelf, before),
  ).rejects.toThrow("event changed");
  await organizer.mutation(api.tournaments.rounds.publishPairings, { roundId });
  await expect(
    me.mutation(api.tournaments.player.dropSelf, {
      tournamentId,
      expectedDropToken: next.dropToken!,
    }),
  ).rejects.toThrow("event changed");
  expect((await matchState(t, newMatch)).revisions).toHaveLength(0);
  expect(
    await auditEventsOfType(t, tournamentId, "player_dropped"),
  ).toHaveLength(0);
});

test("a report invalidates a concession warning and the same review cannot drop twice", async () => {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedStartedTournament(t, 4);
  const me = t.withIdentity(playerIdentity(1));
  const read = () =>
    me.query(api.tournaments.player.getMyCurrentMatch, { tournamentId });
  const view = await read();
  if (view.kind !== "match") throw new Error("Expected a match");
  const staff = t.withIdentity(organizerIdentity);
  const opponent = await opponentNumber(
    t,
    view.match._id,
    registrationIds[0],
    registrationIds,
  );
  const beforeReport = await reviewOrganizerDrop(
    staff,
    registrationIds[opponent - 1],
  );
  await me.mutation(api.tournaments.player.reportMyMatchResult, {
    matchId: view.match._id,
    myGameWins: 2,
    opponentGameWins: 1,
    gameDraws: 1,
  });
  await expect(
    staff.mutation(
      api.tournaments.registrations.dropRegistration,
      beforeReport,
    ),
  ).rejects.toThrow("changed");
  await expect(
    me.mutation(api.tournaments.player.dropSelf, {
      tournamentId,
      expectedDropToken: view.dropToken!,
    }),
  ).rejects.toThrow("event changed");
  const reviewed = {
    tournamentId,
    expectedDropToken: (await read()).dropToken!,
  };
  const drop = () => me.mutation(api.tournaments.player.dropSelf, reviewed);
  const attempts = await Promise.allSettled([drop(), drop()]);
  expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(1);
  expect(
    await auditEventsOfType(t, tournamentId, "player_dropped"),
  ).toHaveLength(1);
  expect((await read()).dropToken).toBeUndefined();
  expect(
    await me.query(api.tournaments.player.getMyMatchHistory, { tournamentId }),
  ).toMatchObject([{ myGameDraws: 1, result: "win", resultKind: "played" }]);
});

test.each([false, true])(
  "a stale reinstatement cannot undo a second drop on the same seat (same clock %s)",
  async (sameClock) => {
    const t = createConvexTest();
    const { tournamentId, registrationIds } = await seedStartedTournament(t, 4);
    const registrationId = registrationIds[0];
    const owner = t.withIdentity(organizerIdentity);
    const other = playerIdentity(10);
    const staff = t.withIdentity(other);
    const player = t.withIdentity(playerIdentity(1));
    const { registrations, rounds } = api.tournaments;
    const [{ organization }] = await owner.query(
      api.organizations.listMine,
      {},
    );
    await owner.mutation(api.organizations.inviteMember, {
      organizationId: organization._id,
      email: other.email,
      role: "staff",
    });
    await staff.mutation(api.users.upsertMe, {});
    await playOutCurrentRound(t, tournamentId);
    const clock = sameClock
      ? vi.spyOn(Date, "now").mockReturnValue(Date.now())
      : undefined;
    try {
      // Two commits on a stopped clock put every later one in the same
      // millisecond, so both drops below carry the same updatedAt.
      if (sameClock) for (let i = 0; i < 2; i++) await t.run(async () => {});
      await reviewAndDrop(player, tournamentId);
      const stale = await reviewReinstatement(owner, registrationId);
      const firstDrop = await t.run((ctx) =>
        ctx.db.get("tournamentRegistrations", registrationId),
      );
      await organizerReinstate(staff, registrationId);
      const oldStaffDrop = await reviewOrganizerDrop(owner, registrationId);
      const { dropToken } = await player.query(
        api.tournaments.player.getMyCurrentMatch,
        { tournamentId },
      );
      await reviewAndDrop(player, tournamentId);
      const fresh = await reviewReinstatement(owner, registrationId);
      expect(fresh.expectedRevision).toBe(stale.expectedRevision);
      expect(fresh.expectedReinstateVersion).toBeGreaterThan(
        stale.expectedReinstateVersion,
      );
      const before = await t.run((ctx) =>
        ctx.db.get("tournamentRegistrations", registrationId),
      );
      if (sameClock) expect(before?.updatedAt).toBe(firstDrop?.updatedAt);
      expect(before).toMatchObject({
        entryStatus: "confirmed",
        participationStatus: "dropped",
      });
      await expect(
        owner.mutation(registrations.reinstateRegistration, stale),
      ).rejects.toThrow("changed");
      await expect(
        owner.mutation(registrations.reinstateRegistration, { registrationId }),
      ).rejects.toThrow("changed");
      expect(
        await t.run((ctx) =>
          ctx.db.get("tournamentRegistrations", registrationId),
        ),
      ).toEqual(before);
      expect(
        await t.run((ctx) => tournamentState(ctx, tournamentId)),
      ).toMatchObject({ confirmedRegistrationCount: 4 });
      const dropped = () =>
        t.run(
          async (ctx) => (await participationCounts(ctx, tournamentId)).dropped,
        );
      expect(await dropped()).toBe(1);
      expect(
        await auditEventsOfType(t, tournamentId, "player_reinstated"),
      ).toHaveLength(1);
      const pair = async () => {
        const roundId = await owner.mutation(rounds.generateNextRound, {
          tournamentId,
        });
        const rows = await owner.query(rounds.listRoundPairings, { roundId });
        return rows.flatMap((row) => row.players.map((p) => p.playerId));
      };
      if (!sameClock) {
        expect(await pair()).not.toContain(registrationId);
        await playOutCurrentRound(t, tournamentId);
      }
      await owner.mutation(registrations.reinstateRegistration, fresh);
      // Even when the pairing and timestamp are identical, old drop
      // confirmations must not reverse this new decision either.
      await expect(
        owner.mutation(registrations.dropRegistration, oldStaffDrop),
      ).rejects.toThrow("changed");
      await expect(
        player.mutation(api.tournaments.player.dropSelf, {
          tournamentId,
          expectedDropToken: dropToken!,
        }),
      ).rejects.toThrow("changed");
      expect(
        await t.run((ctx) =>
          ctx.db.get("tournamentRegistrations", registrationId),
        ),
      ).toMatchObject({
        entryStatus: "confirmed",
        participationStatus: "active",
      });
      expect(
        await t.run((ctx) => tournamentState(ctx, tournamentId)),
      ).toMatchObject({ confirmedRegistrationCount: 4 });
      expect(await dropped()).toBe(0);
      expect(
        await auditEventsOfType(t, tournamentId, "player_reinstated"),
      ).toHaveLength(2);
      expect(
        await auditEventsOfType(t, tournamentId, "player_dropped"),
      ).toHaveLength(2);
      expect(await pair()).toContain(registrationId);
    } finally {
      clock?.mockRestore();
    }
  },
);
