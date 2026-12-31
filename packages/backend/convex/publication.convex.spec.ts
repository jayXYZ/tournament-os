import { expect, test } from "vitest";
import { api } from "./_generated/api";
import {
  organizerDrop,
  organizerIdentity,
  playerIdentity,
  playOutCurrentRound,
  rawSeed,
  seedTournamentWithPlayers,
  playerStandings,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const { lifecycle, rounds, player, publicResults, registrations } =
  api.tournaments;

async function field(count = 1) {
  const t = createConvexTest(true);
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Publication Cup",
    playerCount: 4,
    autoPublishPairings: false,
    phases: [
      { phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: count },
    ],
  });
  const staff = t.withIdentity(organizerIdentity);
  const entrant = t.withIdentity(playerIdentity(1));
  const args = { tournamentId };
  const { tournament } = await staff.query(lifecycle.getTournamentSetup, args);
  const page = { publicCode: tournament.publicCode };
  const sharing = async () =>
    (await t.query(lifecycle.getPublicTournament, page))?.publication.decklists;
  return {
    t,
    staff,
    entrant,
    args,
    page,
    registrationIds,
    sharing,
    organizationId: tournament.organizationId,
  };
}

test.each(["owner", "admin", "staff"] as const)(
  "%s can set audiences only with active access before play",
  async (role) => {
    const { t, staff, args, organizationId } = await field();
    const identity = role === "owner" ? organizerIdentity : playerIdentity(10);
    const member = t.withIdentity(identity);
    const update = () =>
      member.mutation(lifecycle.updateTournamentSetup, {
        ...args,
        pairingsAudience: "registered",
        standingsAudience: "registered",
      });
    if (role !== "owner") {
      await staff.mutation(api.organizations.inviteMember, {
        organizationId,
        email: identity.email,
        role,
      });
      await expect(update()).rejects.toThrow();
      await member.mutation(api.users.upsertMe, {});
    }
    await update();
    expect(
      (await member.query(lifecycle.getTournamentSetup, args)).tournament,
    ).toMatchObject({
      pairingsAudience: "registered",
      standingsAudience: "registered",
    });
    const { membership } = await member.query(api.organizations.getById, {
      organizationId,
    });
    if (role !== "owner") {
      await rawSeed(
        t,
        "Simulate loss of active membership with settings open",
        (ctx) =>
          ctx.db.patch("organizationMemberships", membership._id, {
            status: "inactive",
          }),
      );
      await expect(update()).rejects.toThrow();
      await expect(
        member.query(lifecycle.getTournamentSetup, args),
      ).rejects.toThrow();
    } else {
      await staff.mutation(rounds.startTournament, args);
      await expect(update()).rejects.toThrow(/locked/);
    }
  },
);

test("an invite opens the private page but grants no registered audience, player or staff access", async () => {
  const { t, staff, args, entrant, page, registrationIds } = await field();
  await staff.mutation(lifecycle.updateTournamentSetup, {
    ...args,
    decklistRequired: true,
    decklistPublication: "start",
    decklistAudience: "registered",
    pairingsAudience: "registered",
    standingsAudience: "registered",
    registrationRequiresApproval: true,
  });
  const pending = t.withIdentity(playerIdentity(6));
  await pending.mutation(registrations.registerSelf, args);
  await staff.mutation(lifecycle.updateTournamentVisibility, {
    ...args,
    visibility: "private",
  });
  const inviteCode = await staff.mutation(
    api.tournaments.invites.regenerateInviteLink,
    args,
  );
  const link = { ...page, inviteCode };
  const roundId = await staff.mutation(rounds.startTournament, args);
  expect(await t.query(lifecycle.getPublicTournament, page)).toBeNull();
  expect(await staff.query(rounds.listRoundPairings, { roundId })).toHaveLength(
    2,
  );
  expect(
    (await entrant.query(publicResults.getPublicMatches, page))?.matches,
  ).toEqual([]);
  expect(
    (await entrant.query(lifecycle.getPublicTournament, page))?.publication
      .decklists?.canView,
  ).toBe(true);
  await staff.mutation(rounds.publishPairings, { roundId });
  await staff.mutation(api.tournaments.timer.startTimer, args);
  expect(
    (await entrant.query(lifecycle.getPublicTournament, page))?.tournament
      .roundTimer?.roundId,
  ).toBe(roundId);
  expect(
    (await pending.query(lifecycle.getPublicTournament, link))?.tournament
      .roundTimer,
  ).toBeUndefined();
  await playOutCurrentRound(t, args.tournamentId);
  for (const viewer of [t, pending, staff]) {
    expect(
      (await viewer.query(lifecycle.getPublicTournament, link))?.publication,
    ).toMatchObject({
      pairings: false,
      standings: false,
      decklists: { canView: false },
    });
    expect(
      await viewer.query(publicResults.getPublicMatches, { ...link, roundId }),
    ).toBeNull();
    expect(
      await viewer.query(publicResults.getPublicStandings, link),
    ).toBeNull();
    await expect(playerStandings(viewer, args)).rejects.toThrow();
    await expect(
      viewer.query(player.getMyMatchHistory, args),
    ).rejects.toThrow();
    await expect(
      viewer.query(player.getMyCurrentMatch, args),
    ).rejects.toThrow();
  }
  await expect(
    pending.query(rounds.listRoundPairings, { roundId }),
  ).rejects.toThrow();
  await organizerDrop(staff, registrationIds[0]);
  expect(
    (await entrant.query(publicResults.getPublicMatches, page))?.matches,
  ).toHaveLength(2);
  expect(
    (await entrant.query(publicResults.getPublicStandings, page))?.standings
      ?.rows,
  ).toHaveLength(4);
  expect(
    (await playerStandings(entrant, args))?.rows.filter((row) => row.isMe),
  ).toHaveLength(1);
  expect(
    (await entrant.query(player.getMyCurrentMatch, args)).myRegistrationStatus,
  ).toBe("dropped");
});

test.each([
  [true, false],
  [false, true],
  [false, false],
])(
  "event and profile independently allow matches %s and standings %s",
  async (pairings, standings) => {
    const { t, staff, entrant, args, page } = await field();
    await staff.mutation(lifecycle.updateTournamentSetup, {
      ...args,
      pairingsAudience: pairings ? "event" : "registered",
      standingsAudience: standings ? "event" : "registered",
    });
    await staff.mutation(rounds.startTournament, args);
    await playOutCurrentRound(t, args.tournamentId);
    await staff.mutation(lifecycle.completeTournament, args);
    const publicCode = String(
      (await entrant.query(api.users.me, {}))!.publicCode,
    );
    const profile = {
      publicCode,
      paginationOpts: { numItems: 10, cursor: null },
    };
    const log = { publicCode, ...args };
    for (const viewer of [t, staff, t.withIdentity(playerIdentity(2))]) {
      const confirmed = viewer !== t && viewer !== staff;
      const matchesVisible = pairings || confirmed;
      const ranked = standings || confirmed;
      expect(!!(await viewer.query(publicResults.getPublicMatches, page))).toBe(
        matchesVisible,
      );
      expect(
        !!(await viewer.query(publicResults.getPublicStandings, page)),
      ).toBe(ranked);
      expect(
        !!(await viewer.query(api.users.getPublicPlayerTournamentLog, log)),
      ).toBe(matchesVisible);
      const rows = (
        await viewer.query(api.users.getPublicPlayerResults, profile)
      ).page;
      expect(rows).toHaveLength(matchesVisible || ranked ? 1 : 0);
      if (!rows.length) continue;
      expect(rows[0].matchesVisible).toBe(matchesVisible);
      if (ranked) expect(rows[0]).toHaveProperty("finalRank");
      else {
        expect(rows[0].registrationStatus).toBeNull();
        for (const key of [
          "standingsPending",
          "finalRank",
          "matchPoints",
          "matchWins",
          "matchLosses",
          "matchDraws",
        ])
          expect(rows[0]).not.toHaveProperty(key);
      }
    }
  },
);

test("printing held tables leaves release manual, then phone and slip count once through a rewind", async () => {
  const { t, staff, entrant, args, page, registrationIds } = await field(2);
  await staff.mutation(lifecycle.updateTournamentSetup, {
    ...args,
    pairingsAudience: "registered",
    standingsAudience: "registered",
  });
  const roundId = await staff.mutation(rounds.startTournament, args);
  const print = () =>
    staff.query(rounds.getRoundPrint, {
      ...args,
      roundId,
      kind: "pairings",
      requestKey: "backup",
    });
  const [phone, slip] = await staff.query(rounds.listRoundPairings, {
    roundId,
  });
  expect(await print()).toMatchObject({ held: true });
  expect(await entrant.query(player.getMyMatchHistory, args)).toEqual([]);
  await staff.mutation(rounds.publishPairings, { roundId });
  expect(await print()).toMatchObject({ held: false });
  const reporter = registrationIds.indexOf(phone.players[0].playerId) + 1;
  const slipResult = {
    matchId: slip.match._id,
    playerOneRegistrationId: slip.players[0].playerId,
    playerTwoRegistrationId: slip.players[1].playerId,
    playerOneGameWins: 2,
    playerTwoGameWins: 0,
  };
  await staff.mutation(rounds.recordMatchResult, slipResult);
  await t
    .withIdentity(playerIdentity(reporter))
    .mutation(player.reportMyMatchResult, {
      matchId: phone.match._id,
      myGameWins: 2,
      opponentGameWins: 1,
    });
  await staff.mutation(rounds.completeRound, { roundId });
  const heldId = await staff.mutation(rounds.generateNextRound, args);
  const standings = async () =>
    (await entrant.query(publicResults.getPublicStandings, page))?.standings;
  const first = await standings();
  expect(first?.roundNumber).toBe(1);
  expect(first?.rows.map((r) => r.matchWins + r.matchLosses)).toEqual([
    1, 1, 1, 1,
  ]);
  expect(
    (
      await entrant.query(publicResults.getPublicMatches, {
        ...page,
        roundId: heldId,
      })
    )?.round?.roundId,
  ).toBe(roundId);
  await staff.mutation(lifecycle.updatePairingsAutoPublish, {
    ...args,
    autoPublishPairings: true,
  });
  expect(await entrant.query(player.getMyMatchHistory, args)).toHaveLength(1);
  await staff.mutation(rounds.publishPairings, { roundId: heldId });
  expect(await standings()).toEqual(first);
  await staff.mutation(rounds.rewindLatestRound, args);
  expect(await standings()).toBeNull();
  await staff.mutation(rounds.recordMatchResult, {
    ...slipResult,
    playerOneGameWins: 0,
    playerTwoGameWins: 2,
    note: "Corrected slip",
  });
  await staff.mutation(rounds.completeRound, { roundId });
  const newId = await staff.mutation(rounds.generateNextRound, args);
  expect(newId).not.toBe(heldId);
  expect(
    (await entrant.query(publicResults.getPublicMatches, page))?.round?.roundId,
  ).toBe(newId);
  expect(await standings()).not.toEqual(first);
});

test.each(["off", "completion", "private"] as const)(
  "decklist sharing %s at actual completion",
  async (mode) => {
    const { t, staff, args, sharing } = await field();
    if (mode === "off") {
      await expect(
        staff.mutation(lifecycle.updateTournamentSetup, {
          ...args,
          decklistPublication: "start",
        }),
      ).rejects.toThrow(/collection/);
    } else {
      await staff.mutation(lifecycle.updateTournamentSetup, {
        ...args,
        decklistRequired: true,
        decklistPublication: mode === "private" ? mode : undefined,
      });
      expect(await sharing()).toEqual({
        timing: mode,
        audience: "event",
        canView: false,
      });
    }
    await staff.mutation(rounds.startTournament, args);
    await playOutCurrentRound(t, args.tournamentId);
    expect((await sharing())?.canView).toBeFalsy();
    await staff.mutation(lifecycle.completeTournament, args);
    if (mode === "off") expect(await sharing()).toBeUndefined();
    else expect((await sharing())?.canView).toBe(mode === "completion");
  },
);

test.each(["completion", "start"] as const)(
  "rewind and cancellation respect %s timing",
  async (timing) => {
    const { staff, args, sharing } = await field();
    await staff.mutation(lifecycle.updateTournamentSetup, {
      ...args,
      decklistRequired: true,
      decklistPublication: timing,
    });
    expect((await sharing())?.canView).toBe(false);
    await staff.mutation(rounds.startTournament, args);
    expect((await sharing())?.canView).toBe(timing === "start");
    await staff.mutation(rounds.rewindLatestRound, args);
    expect((await sharing())?.canView).toBe(false);
    await staff.mutation(rounds.startTournament, args);
    await staff.mutation(lifecycle.cancelTournament, args);
    expect((await sharing())?.canView).toBe(timing === "start");
  },
);

test("cancellation after a round-one rewind keeps start-time lists private", async () => {
  const { staff, args, sharing } = await field();
  await staff.mutation(lifecycle.updateTournamentSetup, {
    ...args,
    decklistRequired: true,
    decklistPublication: "start",
  });
  await staff.mutation(rounds.startTournament, args);
  await staff.mutation(rounds.rewindLatestRound, args);
  await staff.mutation(lifecycle.cancelTournament, args);
  expect((await sharing())?.canView).toBe(false);
});

test("a player cut from playoffs keeps access without seeing the held cut", async () => {
  const t = createConvexTest(true);
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Registered playoffs",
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
        phaseRoundMode: "dynamic",
        phaseType: "single_elimination",
      },
    ],
  });
  const staff = t.withIdentity(organizerIdentity);
  const args = { tournamentId };
  await staff.mutation(lifecycle.updateTournamentSetup, {
    ...args,
    standingsAudience: "registered",
    pairingsAudience: "registered",
  });
  const {
    tournament: { publicCode },
  } = await staff.query(lifecycle.getTournamentSetup, args);
  await staff.mutation(rounds.startTournament, args);
  await playOutCurrentRound(t, tournamentId);
  const roundId = await staff.mutation(rounds.generateNextRound, args);
  const entrants = [1, 2, 3, 4].map((n) => t.withIdentity(playerIdentity(n)));
  const seats = await Promise.all(
    entrants.map((entrant) =>
      entrant.query(registrations.getMyRegistration, args),
    ),
  );
  const cut =
    entrants[
      seats.findIndex((seat) => seat?.participationStatus === "eliminated")
    ];
  const standings = async () =>
    (await cut.query(publicResults.getPublicStandings, { publicCode }))
      ?.standings;
  const matches = async () =>
    (await cut.query(publicResults.getPublicMatches, { publicCode, roundId }))
      ?.round?.roundNumber;
  const swiss = await standings();
  expect(swiss?.rows).toHaveLength(4);
  for (const row of swiss!.rows)
    expect(row).not.toHaveProperty("registrationStatus");
  expect(await matches()).toBe(1);
  await staff.mutation(rounds.publishPairings, { roundId });
  expect(await standings()).toEqual(swiss);
  expect(await matches()).toBe(2);
});

test("decklists alone can require a confirmed entry", async () => {
  const { t, staff, entrant, args, page } = await field();
  await staff.mutation(lifecycle.updateTournamentSetup, {
    ...args,
    decklistRequired: true,
    decklistAudience: "registered",
  });
  await staff.mutation(rounds.startTournament, args);
  await playOutCurrentRound(t, args.tournamentId);
  await staff.mutation(lifecycle.completeTournament, args);
  for (const viewer of [t, staff, entrant]) {
    expect(
      (await viewer.query(lifecycle.getPublicTournament, page))?.publication,
    ).toEqual({
      pairings: true,
      standings: true,
      standingsOpen: true,
      decklists: {
        audience: "registered",
        timing: "completion",
        canView: viewer === entrant,
      },
    });
  }
});

test("pausing collection hides the policy and resuming preserves private lists", async () => {
  const { staff, args, sharing } = await field();
  await staff.mutation(lifecycle.updateTournamentSetup, {
    ...args,
    decklistRequired: true,
    decklistPublication: "private",
  });
  await staff.mutation(lifecycle.updateTournamentSetup, {
    ...args,
    decklistRequired: false,
  });
  expect(await sharing()).toBeUndefined();
  await staff.mutation(lifecycle.updateTournamentSetup, {
    ...args,
    decklistRequired: true,
  });
  expect(await sharing()).toMatchObject({ timing: "private", canView: false });
});
