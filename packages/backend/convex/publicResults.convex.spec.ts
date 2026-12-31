/// <reference types="vite/client" />

// Public Results (CONTEXT.md, model/publicResults.ts): the event page's
// standings and matches. The suite pins the boundary — who may read them
// (by default, getPublicTournament's viewers), what a held round leaves visible
// (nothing), and what the projection carries (no seed, no tiebreakRandom,
// no organizer-only fields) — alongside the content itself for Swiss and
// single-elimination play.
import type { TestConvex } from "convex-test";
import { expect, test } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { publicPlayerName } from "./model/publicResults";
import schema from "./schema";
import {
  organizerReinstate,
  organizerDrop,
  currentRound,
  organizerIdentity,
  playOutCurrentRound,
  playerIdentity,
  registerPlayers,
  seedOrganizer,
  seedTournamentWithPlayers,
  playerStandings,
  storeEmailName,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

type Convex = TestConvex<typeof schema>;

test("a signed-out viewer reads a public event's standings and matches", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Public Results",
    playerCount: 5,
    playerNames: ["Ada", "Brook", "Cal", "Dee", "Eve"],
  });
  const publicCode = await publicCodeOf(t, tournamentId);
  await start(t, tournamentId);

  // Round one is live: its pairings are out (auto-release), nothing has
  // completed, so there are matches but no standings yet.
  const live = await t.query(api.tournaments.publicResults.getPublicMatches, {
    publicCode,
  });
  expect(live?.round).toMatchObject({
    roundNumber: 1,
    roundStatus: "in_progress",
    phaseType: "swiss",
  });
  expect(live?.phases).toHaveLength(1);
  expect(live?.matches).toHaveLength(3);
  const names = live!.matches.flatMap((match) =>
    match.players.map((player) => player.name),
  );
  expect(names.sort()).toEqual(["Ada", "Brook", "Cal", "Dee", "Eve"]);
  // Five players: one bye, completed at pairing time, without a table.
  const byes = live!.matches.filter((match) =>
    match.players.some((player) => player.isBye),
  );
  expect(byes).toHaveLength(1);
  expect(byes[0]).toMatchObject({
    tableNumber: null,
    matchStatus: "completed",
    resultKind: "bye",
  });
  expect(
    live!.matches.filter((match) => match.matchStatus === "upcoming"),
  ).toHaveLength(2);
  expect(
    await t.query(api.tournaments.publicResults.getPublicStandings, {
      publicCode,
    }),
  ).toEqual({ standings: null });

  // An organizer-entered result shows on the next read of the same query —
  // the page's subscription re-runs on exactly this write.
  const played = live!.matches.find((match) => match.tableNumber === 1)!;
  const pairing = await organizerPairing(t, tournamentId, 1);
  await t
    .withIdentity(organizerIdentity)
    .mutation(api.tournaments.rounds.recordMatchResult, {
      matchId: pairing.match._id,
      playerOneRegistrationId: pairing.players[0].playerId,
      playerTwoRegistrationId: pairing.players[1].playerId,
      playerOneGameWins: 2,
      playerTwoGameWins: 1,
    });
  const afterResult = await t.query(
    api.tournaments.publicResults.getPublicMatches,
    { publicCode },
  );
  const updated = afterResult!.matches.find(
    (match) => match.matchId === played.matchId,
  );
  expect(updated).toMatchObject({
    matchStatus: "completed",
    resultKind: "played",
    playerReported: false,
  });
  expect(updated!.players.map((player) => player.gameWins)).toEqual([2, 1]);

  // Completing the round publishes its standings in rank order, with the
  // same tiebreak values the player standings show.
  await playOutCurrentRound(t, tournamentId);
  const standings = await t.query(
    api.tournaments.publicResults.getPublicStandings,
    { publicCode },
  );
  expect(standings?.standings?.roundNumber).toBe(1);
  expect(standings?.standings?.rows.map((row) => row.rank)).toEqual([
    1, 2, 3, 4, 5,
  ]);
  const player = await playerStandings(t.withIdentity(playerIdentity(1)), {
    tournamentId,
  });
  expect(player?.rows.map(({ isMe: _isMe, ...row }) => row)).toEqual(
    standings?.standings?.rows,
  );
});

test("the projection carries no seed, tiebreakRandom, or organizer-only data", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Projection",
    playerCount: 4,
  });
  const publicCode = await publicCodeOf(t, tournamentId);
  await start(t, tournamentId);
  await playOutCurrentRound(t, tournamentId);
  const organizer = t.withIdentity(organizerIdentity);
  await organizer.mutation(api.tournaments.rounds.generateNextRound, {
    tournamentId,
  });
  // A scored match in the round being read, with an organizer's note on it.
  const pairing = await organizerPairing(t, tournamentId, 1);
  await organizer.mutation(api.tournaments.rounds.recordMatchResult, {
    matchId: pairing.match._id,
    playerOneRegistrationId: pairing.players[0].playerId,
    playerTwoRegistrationId: pairing.players[1].playerId,
    playerOneGameWins: 2,
    playerTwoGameWins: 0,
    note: "organizer-only-note",
  });

  const standings = await t.query(
    api.tournaments.publicResults.getPublicStandings,
    { publicCode },
  );
  const matches = await t.query(
    api.tournaments.publicResults.getPublicMatches,
    { publicCode },
  );
  expect(standings?.standings?.rows).toHaveLength(4);
  expect(matches?.round?.roundNumber).toBe(2);
  expect(
    matches?.matches.filter((match) => match.matchStatus === "completed"),
  ).toHaveLength(1);
  expect(JSON.stringify(matches)).not.toContain("organizer-only-note");

  const forbidden = [
    "seed",
    "tiebreakRandom",
    "playerId",
    "opponentIds",
    "opponentPlayerId",
    "reportedByRegistrationId",
    "email",
    "organizerLabel",
    "sortKey",
    "tournamentId",
    "note",
  ];
  for (const payload of [standings, matches]) {
    const keys = allKeys(payload);
    for (const key of forbidden) {
      expect(keys).not.toContain(key);
    }
  }
  // Names are the player-safe stamps — never an email.
  const serialized = JSON.stringify([standings, matches]);
  expect(serialized).not.toContain("@");
});

test("a private event's results need the same access as its page", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Private Results",
    playerCount: 4,
  });
  const organizer = t.withIdentity(organizerIdentity);
  await organizer.mutation(
    api.tournaments.lifecycle.updateTournamentVisibility,
    { tournamentId, visibility: "private" },
  );
  const inviteCode = await organizer.mutation(
    api.tournaments.invites.regenerateInviteLink,
    { tournamentId },
  );
  const publicCode = await publicCodeOf(t, tournamentId);
  await start(t, tournamentId);
  await playOutCurrentRound(t, tournamentId);

  // Refused: signed out, a signed-in stranger, and a wrong code — the same
  // nulls getPublicTournament gives them.
  const stranger = t.withIdentity(playerIdentity(50));
  for (const [viewer, code] of [
    [t, undefined],
    [stranger, undefined],
    [t, "0000000000"],
  ] as const) {
    const args = { publicCode, inviteCode: code };
    expect(
      await viewer.query(api.tournaments.lifecycle.getPublicTournament, args),
    ).toBeNull();
    expect(
      await viewer.query(
        api.tournaments.publicResults.getPublicStandings,
        args,
      ),
    ).toBeNull();
    expect(
      await viewer.query(api.tournaments.publicResults.getPublicMatches, args),
    ).toBeNull();
  }

  // Admitted: the invite code, even signed out, and a registered player.
  for (const [viewer, code] of [
    [t, inviteCode],
    [t.withIdentity(playerIdentity(1)), undefined],
  ] as const) {
    const args = { publicCode, inviteCode: code };
    expect(
      await viewer.query(
        api.tournaments.publicResults.getPublicStandings,
        args,
      ),
    ).toMatchObject({ standings: { roundNumber: 1 } });
    expect(
      await viewer.query(api.tournaments.publicResults.getPublicMatches, args),
    ).toMatchObject({ round: { roundNumber: 1 } });
  }
});

test("a round held for the organizer is absent until its pairings are released", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Held Pairings",
    playerCount: 4,
    autoPublishPairings: false,
  });
  const publicCode = await publicCodeOf(t, tournamentId);
  await start(t, tournamentId);
  const held = await currentRound(t, tournamentId);
  expect(held.pairingsPublishedAt).toBeUndefined();

  // Nothing about round one shows, even when its id is asked for directly.
  for (const roundId of [undefined, held._id]) {
    expect(
      await t.query(api.tournaments.publicResults.getPublicMatches, {
        publicCode,
        roundId,
      }),
    ).toEqual({ phases: [], round: null, matches: [] });
  }
  expect(
    await t.query(api.tournaments.publicResults.getPublicStandings, {
      publicCode,
    }),
  ).toEqual({ standings: null });

  // Released, it appears.
  const organizer = t.withIdentity(organizerIdentity);
  await organizer.mutation(api.tournaments.rounds.publishPairings, {
    roundId: held._id,
  });
  const released = await t.query(
    api.tournaments.publicResults.getPublicMatches,
    { publicCode },
  );
  expect(released?.round?.roundId).toBe(held._id);
  expect(released?.matches).toHaveLength(2);

  // Round two is paired but held: the index lists only round one, the
  // default stays on it, and asking for round two by id answers the same.
  await playOutCurrentRound(t, tournamentId);
  await organizer.mutation(api.tournaments.rounds.generateNextRound, {
    tournamentId,
  });
  const second = await currentRound(t, tournamentId);
  expect(second.roundNumber).toBe(2);
  expect(second.pairingsPublishedAt).toBeUndefined();
  const byDefault = await t.query(
    api.tournaments.publicResults.getPublicMatches,
    { publicCode },
  );
  const byId = await t.query(api.tournaments.publicResults.getPublicMatches, {
    publicCode,
    roundId: second._id,
  });
  expect(byId).toEqual(byDefault);
  expect(byDefault?.phases[0].rounds.map((round) => round.roundNumber)).toEqual(
    [1],
  );
  expect(byDefault?.round).toMatchObject({
    roundNumber: 1,
    roundStatus: "completed",
  });
  // Standings stay on round one: the held round has no results to leak.
  expect(
    await t.query(api.tournaments.publicResults.getPublicStandings, {
      publicCode,
    }),
  ).toMatchObject({ standings: { roundNumber: 1 } });

  // A released round id from another event is ignored the same way.
  const otherEvent = await seedEventBeside(t, tournamentId, "Other", 4);
  await start(t, otherEvent);
  const otherRound = await currentRound(t, otherEvent);
  expect(otherRound.pairingsPublishedAt).toBeDefined();
  expect(
    await t.query(api.tournaments.publicResults.getPublicMatches, {
      publicCode,
      roundId: otherRound._id,
    }),
  ).toEqual(byDefault);
});

test("before play starts the results are empty, not refused", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Not Yet",
    playerCount: 4,
  });
  const publicCode = await publicCodeOf(t, tournamentId);
  expect(
    await t.query(api.tournaments.publicResults.getPublicStandings, {
      publicCode,
    }),
  ).toEqual({ standings: null });
  expect(
    await t.query(api.tournaments.publicResults.getPublicMatches, {
      publicCode,
    }),
  ).toEqual({ phases: [], round: null, matches: [] });
  // An unknown code is refused like the page.
  expect(
    await t.query(api.tournaments.publicResults.getPublicMatches, {
      publicCode: "ZZZZZZ",
    }),
  ).toBeNull();
});

test("earlier rounds stay reachable, and completed and cancelled events keep their record", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Full Run",
    playerCount: 4,
    phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 2 }],
  });
  const publicCode = await publicCodeOf(t, tournamentId);
  const organizer = t.withIdentity(organizerIdentity);
  await start(t, tournamentId);
  const { round: first } = await playOutCurrentRound(t, tournamentId);
  await organizer.mutation(api.tournaments.rounds.generateNextRound, {
    tournamentId,
  });
  await playOutCurrentRound(t, tournamentId);
  await organizer.mutation(api.tournaments.lifecycle.completeTournament, {
    tournamentId,
  });

  const final = await t.query(api.tournaments.publicResults.getPublicMatches, {
    publicCode,
  });
  expect(final?.phases[0].rounds.map((round) => round.roundNumber)).toEqual([
    1, 2,
  ]);
  expect(final?.round?.roundNumber).toBe(2);
  const earlier = await t.query(
    api.tournaments.publicResults.getPublicMatches,
    { publicCode, roundId: first._id },
  );
  expect(earlier?.round?.roundNumber).toBe(1);
  expect(
    earlier?.matches.every((match) => match.matchStatus === "completed"),
  ).toBe(true);
  expect(
    await t.query(api.tournaments.publicResults.getPublicStandings, {
      publicCode,
    }),
  ).toMatchObject({ standings: { roundNumber: 2 } });

  // A cancelled event shows what it reached, including an unfinished
  // released round.
  const cancelled = await seedEventBeside(t, tournamentId, "Called Off", 4);
  const cancelledCode = await publicCodeOf(t, cancelled);
  await start(t, cancelled);
  await playOutCurrentRound(t, cancelled);
  await organizer.mutation(api.tournaments.rounds.generateNextRound, {
    tournamentId: cancelled,
  });
  await organizer.mutation(api.tournaments.lifecycle.cancelTournament, {
    tournamentId: cancelled,
  });
  expect(
    await t.query(api.tournaments.publicResults.getPublicStandings, {
      publicCode: cancelledCode,
    }),
  ).toMatchObject({ standings: { roundNumber: 1 } });
  expect(
    await t.query(api.tournaments.publicResults.getPublicMatches, {
      publicCode: cancelledCode,
    }),
  ).toMatchObject({ round: { roundNumber: 2, roundStatus: "in_progress" } });
});

test("a single-elimination phase shows its bracket rounds and playoff standings", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const organizer = t.withIdentity(organizerIdentity);
  const tournamentId: Id<"tournaments"> = await organizer.mutation(
    api.tournaments.lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name: "Bracket",
      startDate: Date.now(),
      playerCapacity: 8,
      format: "standard",
      phases: [
        {
          phaseOrder: 1,
          phaseType: "single_elimination",
          phaseRoundMode: "dynamic",
        },
      ],
    },
  );
  await organizer.mutation(
    api.tournaments.lifecycle.updatePairingsAutoPublish,
    { tournamentId, autoPublishPairings: true },
  );
  await organizer.mutation(api.tournaments.lifecycle.publishTournament, {
    tournamentId,
  });
  await registerPlayers(t, tournamentId, 6);
  const publicCode = await publicCodeOf(t, tournamentId);
  await start(t, tournamentId);

  // Six players in an eight-seat bracket: two byes and two played matches.
  const quarterfinals = await t.query(
    api.tournaments.publicResults.getPublicMatches,
    { publicCode },
  );
  expect(quarterfinals?.round).toMatchObject({
    roundName: "Quarterfinals",
    phaseType: "single_elimination",
  });
  expect(quarterfinals?.phases[0]).toMatchObject({
    phaseType: "single_elimination",
  });
  expect(
    quarterfinals?.matches.filter((match) =>
      match.players.some((player) => player.isBye),
    ),
  ).toHaveLength(2);
  expect(quarterfinals?.matches).toHaveLength(4);

  await playOutCurrentRound(t, tournamentId);
  const standings = await t.query(
    api.tournaments.publicResults.getPublicStandings,
    { publicCode },
  );
  const statuses = standings!.standings!.rows.map((row) => row.playoffStatus);
  expect(statuses.filter((status) => status === "active")).toHaveLength(4);
  expect(statuses.filter((status) => status === "eliminated")).toHaveLength(2);
  expect(
    standings!
      .standings!.rows.filter((row) => row.playoffStatus === "eliminated")
      .every((row) => row.eliminatedInRoundNumber === 1),
  ).toBe(true);
});

test.each([true, false])(
  "only a completed final names a champion (finish bracket: %s)",
  async (finish) => {
    const t = createConvexTest();
    const { tournamentId } = await seedTournamentWithPlayers(t, {
      name: "Bracket completion",
      playerCount: 4,
      phases: [
        {
          phaseOrder: 1,
          phaseType: "single_elimination",
          phaseRoundMode: "dynamic",
        },
      ],
    });
    const owner = t.withIdentity(organizerIdentity);
    const { rounds, lifecycle } = api.tournaments;
    const args = { tournamentId };
    const semi = await owner.mutation(rounds.startTournament, args);
    await playOutCurrentRound(t, tournamentId);
    const statuses = async (roundId: Id<"tournamentRounds">) =>
      (await owner.query(rounds.listRoundStandings, { roundId })).map(
        (r) => r.standing.playoffStatus,
      );
    const live = await statuses(semi);
    expect(live).toEqual(["active", "active", "eliminated", "eliminated"]);
    if (finish) {
      const final = await owner.mutation(rounds.generateNextRound, args);
      await playOutCurrentRound(t, tournamentId);
      expect((await statuses(final))[0]).toBe("active");
      await owner.mutation(lifecycle.completeTournament, args);
      expect(await statuses(final)).toEqual([
        "champion",
        "eliminated",
        "eliminated",
        "eliminated",
      ]);
      expect(await statuses(semi)).toEqual(live);
    } else {
      await owner.mutation(lifecycle.completeTournament, args);
      expect(await statuses(semi)).toEqual([
        null,
        null,
        "eliminated",
        "eliminated",
      ]);
    }
  },
);

test("a final cannot reorder the two Swiss players who missed the cut", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Swiss order",
    playerCount: 4,
    phases: [
      {
        phaseOrder: 1,
        phaseRoundMode: "fixed",
        phaseTotalRounds: 1,
        phaseCutoff: { kind: "top_X_players", playerCount: 2 },
      },
      {
        phaseOrder: 2,
        phaseType: "single_elimination",
        phaseRoundMode: "dynamic",
      },
    ],
  });
  const { rounds, lifecycle, publicResults } = api.tournaments;
  const owner = t.withIdentity(organizerIdentity);
  const publicCode = await publicCodeOf(t, tournamentId);
  await start(t, tournamentId);
  const { round } = await playOutCurrentRound(t, tournamentId);
  const swiss = await owner.query(rounds.listRoundStandings, {
    roundId: round._id,
  });
  // Both losers have 100% OMW. Make fourth's opponent win the final so
  // recalculating the order on playoff OMW would reverse third and fourth.
  const winner = swiss[3].standing.opponentIds![0];
  const roundId = await owner.mutation(rounds.generateNextRound, {
    tournamentId,
  });
  const [{ match, players }] = await owner.query(rounds.listRoundPairings, {
    roundId,
  });
  await owner.mutation(rounds.recordMatchResult, {
    matchId: match._id,
    playerOneRegistrationId: winner,
    playerTwoRegistrationId: players.find((p) => p.playerId !== winner)!
      .playerId,
    playerOneGameWins: 2,
    playerTwoGameWins: 0,
  });
  await owner.mutation(rounds.completeRound, { roundId });
  await owner.mutation(lifecycle.completeTournament, { tournamentId });
  const managed = await owner.query(rounds.listRoundStandings, { roundId });
  expect(managed.slice(2).map((r) => r.standing.playerId)).toEqual(
    swiss.slice(2).map((r) => r.standing.playerId),
  );
  const names = swiss.slice(2).map((r) => r.playerName);
  const published = await t.query(publicResults.getPublicStandings, {
    publicCode,
  });
  const personal = await playerStandings(t.withIdentity(playerIdentity(1)), {
    tournamentId,
  });
  for (const rows of [published!.standings!.rows, personal!.rows]) {
    expect(rows.slice(2).map((r) => r.name)).toEqual(names);
    expect(rows[0].playoffStatus).toBe("champion");
  }
  expect(managed[0].standing.playoffStatus).toBe("champion");
  const sheet = await owner.query(rounds.getRoundPrint, {
    tournamentId,
    roundId,
    kind: "standings",
    requestKey: "final",
  });
  expect(
    sheet?.kind === "standings" &&
      sheet.rows.slice(2).map((r) => r.player.name),
  ).toEqual(names);
});

test("a held Top 2 stays out of listings and both standings until release", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Held Cut",
    playerCount: 4,
    autoPublishPairings: false,
    phases: [
      {
        phaseOrder: 1,
        phaseRoundMode: "fixed",
        phaseTotalRounds: 1,
        phaseCutoff: { kind: "top_X_players", playerCount: 2 },
      },
      {
        phaseOrder: 2,
        phaseType: "single_elimination",
        phaseRoundMode: "dynamic",
      },
    ],
  });
  const organizer = t.withIdentity(organizerIdentity);
  const entrants = [1, 2, 3, 4].map((n) => t.withIdentity(playerIdentity(n)));
  const { tournament } = await organizer.query(
    api.tournaments.lifecycle.getTournamentSetup,
    { tournamentId },
  );
  const { publicCode, startDate, organizationId } = tournament;
  const conventionId = await organizer.mutation(
    api.conventions.lifecycle.createConvention,
    {
      organizationId,
      name: "Convention",
      startDate,
      endDate: startDate + 86_400_000,
      playerCapacity: 100,
    },
  );
  await organizer.mutation(api.conventions.lifecycle.publishConvention, {
    conventionId,
  });
  await organizer.mutation(api.conventions.events.attachTournament, {
    conventionId,
    tournamentId,
  });
  await organizer.mutation(api.tournaments.lifecycle.updateTournamentDetails, {
    tournamentId,
    detailsMarkdown: "Prizes",
  });

  // Compare the complete public responses, even when the caller could use
  // a more privileged endpoint. Only registration appears on the schedule.
  async function snapshot(lifecycle: "registration" | "in_progress") {
    const summary = {
      _id: tournamentId,
      name: "Held Cut",
      publicCode,
      format: "standard",
      lifecycle,
      startDate,
      timeZone: "UTC",
      playerCapacity: 16,
      isTestEvent: false,
    };
    const listing = {
      ...summary,
      conventionId,
      organizationName: "Test Org",
      registeredCount: 4,
    };
    const read = async (viewer: Pick<Convex, "query">) => ({
      schedule: (
        await viewer.query(api.tournaments.lifecycle.listPublic, {
          now: startDate,
          view: "upcoming",
          paginationOpts: { cursor: null, numItems: 10 },
        })
      ).page,
      children: (
        await viewer.query(api.conventions.events.listPublicChildEvents, {
          conventionId,
          paginationOpts: { cursor: null, numItems: 10 },
        })
      ).page,
      detail: await viewer.query(
        api.tournaments.lifecycle.getPublicTournament,
        { publicCode },
      ),
      standings: (await viewer.query(
        api.tournaments.publicResults.getPublicStandings,
        { publicCode },
      ))!.standings,
      matches: await viewer.query(
        api.tournaments.publicResults.getPublicMatches,
        { publicCode },
      ),
    });
    const anonymous = await read(t);
    expect(anonymous.schedule).toEqual(
      lifecycle === "registration" ? [listing] : [],
    );
    expect(anonymous.children).toEqual([listing]);
    expect(anonymous.detail).toEqual({
      publication: { pairings: true, standings: true, standingsOpen: true },
      tournament: {
        ...summary,
        visibility: "public",
        decklistRequired: false,
        registrationRequiresApproval: false,
        detailsMarkdown: "Prizes",
      },
      organizerReviewed: true,
      suspended: false,
      organizationName: "Test Org",
      registeredCount: 4,
      badgeGate: null,
      series: null,
      joinAccess: { invited: false, canClaim: false },
      convention: {
        name: "Convention",
        publicCode: expect.any(String),
      },
    });
    expect(await read(organizer)).toEqual(anonymous);
    for (const [index, entrant] of entrants.entries()) {
      expect(await read(entrant)).toEqual(anonymous);
      const { standings } = anonymous;
      const registered = await playerStandings(entrant, { tournamentId });
      expect(registered).toEqual(
        standings && {
          ...standings,
          rows: standings.rows.map((row) => ({
            ...row,
            isMe: row.name === playerIdentity(index + 1).name,
          })),
        },
      );
      const { page: mine } = await entrant.query(
        api.tournaments.registrations.listMyTournaments,
        { paginationOpts: { cursor: null, numItems: 10 } },
      );
      const registration = await entrant.query(
        api.tournaments.registrations.getMyRegistration,
        { tournamentId },
      );
      expect(mine).toEqual([
        {
          tournament: { ...summary, registeredCount: 4 },
          organizationName: "Test Org",
          organizerReviewed: true,
          suspended: false,
          registration: {
            _id: registration!._id,
            entryStatus: registration!.entryStatus,
            participationStatus: registration!.participationStatus,
          },
        },
      ]);
      const keys = allKeys([anonymous, registered, mine, registration]);
      for (const key of [
        "seed",
        "tiebreakRandom",
        "participationCounts",
        "eliminatedByRoundId",
        "eliminatedBeforeRound",
        "opponentIds",
      ]) {
        expect(keys).not.toContain(key);
      }
    }
    return anonymous;
  }

  expect((await snapshot("registration")).standings).toBeNull();
  await start(t, tournamentId);
  const { round: swiss } = await playOutCurrentRound(t, tournamentId);
  const before = await snapshot("in_progress");
  expect(before.standings?.rows.map((row) => row.registrationStatus)).toEqual([
    "active",
    "active",
    "active",
    "active",
  ]);

  await organizer.mutation(api.tournaments.rounds.generateNextRound, {
    tournamentId,
  });
  const playoff = (await organizer.query(
    api.tournaments.rounds.getCurrentRound,
    { tournamentId },
  ))!;
  expect(playoff.roundNumber).toBe(2);
  expect(playoff.pairingsPublishedAt).toBeUndefined();
  expect(await snapshot("in_progress")).toEqual(before);
  expect(
    await t.query(api.tournaments.publicResults.getPublicMatches, {
      publicCode,
      roundId: playoff._id,
    }),
  ).toEqual(before.matches);

  // Only the organizer board exposes the whole cut. Personal actions still
  // need the holder's own eligibility and truthful drop warning.
  const board = async () =>
    organizer.query(api.tournaments.rounds.getPairingsBoard, { tournamentId });
  expect(await board()).toMatchObject({
    tournament: { seed: tournament.seed },
    field: { confirmed: 4, active: 2, eliminated: 2 },
  });
  for (const viewer of [t, entrants[0]]) {
    await expect(
      viewer.query(api.tournaments.rounds.getPairingsBoard, { tournamentId }),
    ).rejects.toThrow();
  }
  const cut = await organizer.query(api.tournaments.rounds.listRoundStandings, {
    roundId: swiss._id,
  });
  expect(cut.map((row) => row.registrationStatus)).toEqual([
    "active",
    "active",
    "eliminated",
    "eliminated",
  ]);
  for (const [index, entrant] of entrants.entries()) {
    const status = cut.find(
      (row) => row.playerName === playerIdentity(index + 1).name,
    )!.registrationStatus;
    const personal = await entrant.query(
      api.tournaments.player.getMyCurrentMatch,
      { tournamentId },
    );
    expect(personal).toMatchObject(
      status === "active"
        ? {
            kind: "pairings_pending",
            myRegistrationStatus: "active",
            dropWouldConcede: true,
          }
        : { kind: "no_match", myRegistrationStatus: "eliminated" },
    );
    expect(personal).not.toHaveProperty("opponent");
    expect(
      (
        await entrant.query(api.tournaments.registrations.getMyRegistration, {
          tournamentId,
        })
      )?.participationStatus,
    ).toBe(status);
  }

  await organizer.mutation(api.tournaments.rounds.publishPairings, {
    roundId: playoff._id,
  });
  const published = await snapshot("in_progress");
  expect(published.matches?.round?.roundId).toBe(playoff._id);
  expect(
    published.standings?.rows.map((row) => row.registrationStatus),
  ).toEqual(cut.map((row) => row.registrationStatus));

  await organizer.mutation(api.tournaments.rounds.rewindLatestRound, {
    tournamentId,
  });
  const rewound = await snapshot("in_progress");
  expect(rewound.matches?.round).toMatchObject({
    roundId: swiss._id,
    roundStatus: "in_progress",
  });
  expect(rewound.matches?.phases).toHaveLength(1);
  expect(rewound.standings).toBeNull();
  expect((await board()).field).toMatchObject({ active: 4, eliminated: 0 });
});

test("holding a second cut keeps the first cut visible in both standings", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Two cuts",
    playerCount: 8,
    autoPublishPairings: false,
    phases: [
      {
        phaseOrder: 1,
        phaseRoundMode: "fixed",
        phaseTotalRounds: 1,
        phaseCutoff: { kind: "top_X_players", playerCount: 4 },
      },
      {
        phaseOrder: 2,
        phaseRoundMode: "fixed",
        phaseTotalRounds: 1,
        phaseCutoff: { kind: "top_X_players", playerCount: 2 },
      },
      {
        phaseOrder: 3,
        phaseType: "single_elimination",
        phaseRoundMode: "dynamic",
      },
    ],
  });
  const publicCode = await publicCodeOf(t, tournamentId);
  const organizer = t.withIdentity(organizerIdentity);
  const entrant = t.withIdentity(playerIdentity(1));
  const read = async () => ({
    public: await t.query(api.tournaments.publicResults.getPublicStandings, {
      publicCode,
    }),
    registered: await playerStandings(entrant, {
      tournamentId,
    }),
  });
  await start(t, tournamentId);
  await playOutCurrentRound(t, tournamentId);
  await organizer.mutation(api.tournaments.rounds.generateNextRound, {
    tournamentId,
  });
  await playOutCurrentRound(t, tournamentId);
  const before = await read();
  for (const standings of [before.public?.standings, before.registered]) {
    expect(
      standings?.rows.filter((row) => row.registrationStatus === "eliminated"),
    ).toHaveLength(4);
  }

  await organizer.mutation(api.tournaments.rounds.generateNextRound, {
    tournamentId,
  });
  const board = await organizer.query(api.tournaments.rounds.getPairingsBoard, {
    tournamentId,
  });
  expect(board.field.eliminated).toBe(6);
  expect(await read()).toEqual(before);

  // Rewind before publishing. Round two reopens, so round one's standings
  // again show the first (published) cut and no trace of the second.
  await organizer.mutation(api.tournaments.rounds.rewindLatestRound, {
    tournamentId,
  });
  const rewound = await read();
  for (const standings of [rewound.public?.standings, rewound.registered]) {
    expect(standings?.roundNumber).toBe(1);
    expect(
      standings?.rows.filter((row) => row.registrationStatus === "eliminated"),
    ).toHaveLength(4);
  }
  await playOutCurrentRound(t, tournamentId);
  const restored = await read();
  const finalId = await organizer.mutation(
    api.tournaments.rounds.generateNextRound,
    { tournamentId },
  );
  expect(await read()).toEqual(restored);

  // A finalist drops. That change is public immediately, even though the
  // new cut and the concession in the held final are still private.
  const [final] = await organizer.query(
    api.tournaments.rounds.listRoundPairings,
    { roundId: finalId },
  );
  const finalist = final.players[0];
  await organizerDrop(organizer, finalist.playerId);
  const dropped = await read();
  for (const standings of [dropped.public?.standings, dropped.registered]) {
    expect(
      standings?.rows.find((row) => row.name === finalist.playerName)
        ?.registrationStatus,
    ).toBe("dropped");
    expect(
      standings?.rows.filter((row) => row.registrationStatus === "eliminated"),
    ).toHaveLength(4);
  }
  await organizer.mutation(api.tournaments.lifecycle.cancelTournament, {
    tournamentId,
  });
  expect(await read()).toEqual(dropped);
  expect(
    (
      await t.query(api.tournaments.publicResults.getPublicMatches, {
        publicCode,
      })
    )?.round?.roundNumber,
  ).toBe(2);
});

test("a prior Swiss cut and a drop before no-cut seeding keep distinct statuses in Swiss order", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Swiss cut then no cut",
    playerCount: 6,
    autoPublishPairings: false,
    phases: [
      {
        phaseOrder: 1,
        phaseRoundMode: "fixed",
        phaseTotalRounds: 1,
        phaseCutoff: { kind: "top_X_players", playerCount: 4 },
      },
      {
        phaseOrder: 2,
        phaseRoundMode: "fixed",
        phaseTotalRounds: 1,
        phaseCutoff: null,
      },
      {
        phaseOrder: 3,
        phaseType: "single_elimination",
        phaseRoundMode: "dynamic",
      },
    ],
  });
  const publicCode = await publicCodeOf(t, tournamentId);
  const read = async () =>
    (await t.query(api.tournaments.publicResults.getPublicStandings, {
      publicCode,
    }))!.standings!.rows;
  const staff = t.withIdentity(organizerIdentity);
  const { rounds } = api.tournaments;
  await start(t, tournamentId);
  await playOutCurrentRound(t, tournamentId);
  const roundId = await staff.mutation(rounds.generateNextRound, {
    tournamentId,
  });
  await playOutCurrentRound(t, tournamentId);
  const swiss = await staff.query(rounds.listRoundStandings, { roundId });
  const drop = swiss
    .filter((row) => row.registrationStatus === "active")
    .at(-1)!;
  const outside = swiss.filter(
    (row) => row === drop || row.registrationStatus === "eliminated",
  );
  expect(outside).toHaveLength(3);
  const registrationId = drop.standing.playerId;
  const before = await read();
  await organizerDrop(staff, registrationId);
  await staff.mutation(rounds.generateNextRound, { tournamentId });
  await organizerReinstate(staff, registrationId);
  expect(await read()).toEqual(before);

  // The opener and the final must preserve the same order and reason for exit.
  for (const round of [3, 4]) {
    if (round === 4)
      await staff.mutation(rounds.generateNextRound, { tournamentId });
    await playOutCurrentRound(t, tournamentId);
    const rows = (await read()).slice(3);
    expect(rows.map((row) => row.name)).toEqual(
      outside.map((row) => row.playerName),
    );
    expect(rows.map((row) => row.rank)).toEqual([4, 5, 6]);
    expect(rows.map((row) => row.playoffStatus)).toEqual(
      outside.map((row) => (row === drop ? "eliminated" : "cut")),
    );
    expect(rows.every((row) => row.eliminatedInRoundNumber === null)).toBe(
      true,
    );
  }
});

test("no writer accepts an email address as a name, and one already stored is withheld from everyone", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Email As Name",
    playerCount: 3,
    playerNames: ["Ada", "Brook", "Cal"],
    phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 2 }],
  });
  const publicCode = await publicCodeOf(t, tournamentId);
  const organizer = t.withIdentity(organizerIdentity);
  // The enrollment flow as an organizer can drive it: a guest enrolled by
  // email, then named with that same address.
  const registrationId = await organizer.mutation(
    api.tournaments.registrations.enrollPlayer,
    { tournamentId, email: "walkup@example.test" },
  );
  const refused = "Use a player name instead of an email address.";
  await expect(
    organizer.mutation(api.tournaments.registrations.continueAsGuest, {
      registrationId,
      displayName: "walkup@example.test",
    }),
  ).rejects.toThrow(refused);
  await storeEmailName(t, registrationId, "walkup@example.test");
  const stamped = await t.run(
    async (ctx) => await ctx.db.get("tournamentRegistrations", registrationId),
  );
  expect(stamped?.playerName).toBe("walkup@example.test");
  // Enrollment takes an address without a dotted domain too.
  const localId = await organizer.mutation(
    api.tournaments.registrations.enrollPlayer,
    { tournamentId, email: "local@club" },
  );
  await storeEmailName(t, localId, "local@club");

  await start(t, tournamentId);
  const matches = await t.query(
    api.tournaments.publicResults.getPublicMatches,
    { publicCode },
  );
  const matchNames = matches!.matches.flatMap((match) =>
    match.players.map((player) => player.name),
  );
  // Five players: four names across two matches, and one on the bye.
  expect(matchNames).toHaveLength(5);
  expect(matchNames.filter((name) => name === null)).toHaveLength(2);
  expect(JSON.stringify(matches)).not.toContain("@");

  await playOutCurrentRound(t, tournamentId);
  const standings = await t.query(
    api.tournaments.publicResults.getPublicStandings,
    { publicCode },
  );
  const standingNames = standings!.standings!.rows.map((row) => row.name);
  expect(standingNames.filter((name) => name === null)).toHaveLength(2);
  expect(standingNames.filter((name) => name !== null).sort()).toEqual([
    "Ada",
    "Brook",
    "Cal",
  ]);
  expect(JSON.stringify(standings)).not.toContain("@");

  // The shape is anything either side of an "@": a pasted address can carry
  // a zero-width character or a space that a stricter pattern would miss.
  for (const address of [
    "alex\uFEFF@example.test",
    "alex @example.test",
    "alex@ example.test",
  ]) {
    expect(publicPlayerName(address)).toBeNull();
    await expect(
      organizer.mutation(api.tournaments.registrations.addGuest, {
        tournamentId,
        displayName: address,
      }),
    ).rejects.toThrow(refused);
  }
  // A handle and an ordinary name are not addresses.
  expect(publicPlayerName("@alex")).toBe("@alex");
  expect(publicPlayerName("Alex")).toBe("Alex");

  // Entrants read the same names as the public.
  const playerRows = await playerStandings(t.withIdentity(playerIdentity(1)), {
    tournamentId,
  });
  expect(playerRows?.rows.map(({ isMe: _isMe, ...row }) => row)).toEqual(
    standings!.standings!.rows,
  );
});

test("a cancelled event's public results are frozen", async () => {
  const t = createConvexTest();
  const organizer = t.withIdentity(organizerIdentity);

  // Held pairings cannot be released after the cancel.
  const { tournamentId: heldEvent } = await seedTournamentWithPlayers(t, {
    name: "Cancelled While Held",
    playerCount: 4,
    autoPublishPairings: false,
  });
  const heldCode = await publicCodeOf(t, heldEvent);
  await start(t, heldEvent);
  const held = await currentRound(t, heldEvent);
  await organizer.mutation(api.tournaments.lifecycle.cancelTournament, {
    tournamentId: heldEvent,
  });
  await expect(
    organizer.mutation(api.tournaments.rounds.publishPairings, {
      roundId: held._id,
    }),
  ).rejects.toThrow("Tournament is not in progress");
  expect(
    await t.query(api.tournaments.publicResults.getPublicMatches, {
      publicCode: heldCode,
    }),
  ).toEqual({ phases: [], round: null, matches: [] });

  // A released round's scores cannot change after the cancel.
  const liveEvent = await seedEventBeside(t, heldEvent, "Cancelled Live", 4);
  const liveCode = await publicCodeOf(t, liveEvent);
  await start(t, liveEvent);
  const pairing = await organizerPairing(t, liveEvent, 1);
  await organizer.mutation(api.tournaments.lifecycle.cancelTournament, {
    tournamentId: liveEvent,
  });
  const atCancel = await t.query(
    api.tournaments.publicResults.getPublicMatches,
    { publicCode: liveCode },
  );
  expect(atCancel?.matches).toHaveLength(2);
  await expect(
    organizer.mutation(api.tournaments.rounds.recordMatchResult, {
      matchId: pairing.match._id,
      playerOneRegistrationId: pairing.players[0].playerId,
      playerTwoRegistrationId: pairing.players[1].playerId,
      playerOneGameWins: 2,
      playerTwoGameWins: 0,
    }),
  ).rejects.toThrow("Tournament is not in progress");
  // Nor through a test event's simulated results.
  await t.run(
    async (ctx) =>
      await ctx.db.patch("tournaments", liveEvent, { isTestEvent: true }),
  );
  await expect(
    organizer.mutation(api.tournaments.testing.generateTestRoundResults, {
      tournamentId: liveEvent,
    }),
  ).rejects.toThrow("Tournament is not in progress");
  expect(
    await t.query(api.tournaments.publicResults.getPublicMatches, {
      publicCode: liveCode,
    }),
  ).toEqual(atCancel);
  // Publishing pairings that were already released stays a no-op.
  await organizer.mutation(api.tournaments.rounds.publishPairings, {
    roundId: (await currentRound(t, liveEvent))._id,
  });
});

async function start(t: Convex, tournamentId: Id<"tournaments">) {
  await t
    .withIdentity(organizerIdentity)
    .mutation(api.tournaments.rounds.startTournament, { tournamentId });
}

async function publicCodeOf(t: Convex, tournamentId: Id<"tournaments">) {
  const tournament = await t.run(
    async (ctx) => await ctx.db.get("tournaments", tournamentId),
  );
  if (!tournament) {
    throw new Error("Tournament not found in test setup");
  }
  return tournament.publicCode;
}

// The organizer's view of the current round's pairing at a table.
async function organizerPairing(
  t: Convex,
  tournamentId: Id<"tournaments">,
  tableNumber: number,
) {
  const round = await currentRound(t, tournamentId);
  const pairings = await t
    .withIdentity(organizerIdentity)
    .query(api.tournaments.rounds.listRoundPairings, { roundId: round._id });
  const pairing = pairings.find(
    ({ match }) => match.tableNumber === tableNumber,
  );
  if (!pairing || pairing.players.length !== 2) {
    throw new Error("Pairing not found in test setup");
  }
  return pairing;
}

// A second event in the first one's organization (seedTournamentWithPlayers
// seeds a fresh organizer, so it serves only the first), with the same
// player accounts registered and pairings released automatically.
async function seedEventBeside(
  t: Convex,
  firstTournamentId: Id<"tournaments">,
  name: string,
  playerCount: number,
) {
  const first = await t.run(
    async (ctx) => await ctx.db.get("tournaments", firstTournamentId),
  );
  const organizer = t.withIdentity(organizerIdentity);
  const tournamentId: Id<"tournaments"> = await organizer.mutation(
    api.tournaments.lifecycle.createTournamentWithPhases,
    {
      organizationId: first!.organizationId,
      name,
      startDate: Date.now(),
      playerCapacity: 16,
      format: "standard",
      phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 3 }],
    },
  );
  await organizer.mutation(
    api.tournaments.lifecycle.updatePairingsAutoPublish,
    { tournamentId, autoPublishPairings: true },
  );
  await organizer.mutation(api.tournaments.lifecycle.publishTournament, {
    tournamentId,
  });
  await registerPlayers(t, tournamentId, playerCount);
  return tournamentId;
}

function allKeys(value: unknown, into: Set<string> = new Set()): string[] {
  if (Array.isArray(value)) {
    for (const item of value) {
      allKeys(item, into);
    }
  } else if (value !== null && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      into.add(key);
      allKeys(child, into);
    }
  }
  return [...into];
}
