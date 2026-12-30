import { expect, test } from "vitest";
import { api } from "./_generated/api";
import {
  currentRound,
  organizerIdentity,
  playerIdentity,
  rawSeed,
  seedTournamentWithPlayers,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const { decklists, rounds, timer, lifecycle } = api.tournaments;
const check = decklists.getTableDeckCheck;
const boards = (name: string) => ({
  maindeck: [{ name, quantity: 60 }],
  sideboard: [{ name: "Mountain", quantity: 2 }],
});

async function fixture(
  submissions = 2,
  autoPublishPairings = true,
  playerCount = 2,
) {
  const t = createConvexTest(true);
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Deck check",
    playerCount,
    autoPublishPairings,
  });
  const owner = t.withIdentity(organizerIdentity);
  await owner.mutation(lifecycle.updateTournamentSetup, {
    tournamentId,
    decklistRequired: true,
  });
  for (let i = 0; i < submissions; i++) {
    await t
      .withIdentity(playerIdentity(i + 1))
      .mutation(decklists.submitMyDecklist, {
        tournamentId,
        expectedRevision: 0,
        deckName: "Private title",
        ...boards(i ? "Island" : "Forest"),
      });
  }
  await owner.mutation(rounds.startTournament, { tournamentId });
  const roundId = (await currentRound(t, tournamentId))._id;
  const rows = await owner.query(rounds.listRoundPairings, { roundId });
  const { match, players } = rows.find((row) => row.players.length === 2)!;
  const pairing = {
    matchId: match._id,
    roundId,
    tableNumber: match.tableNumber!,
    registrationIds: players.map((p) => p.playerId),
  };
  const grant = {
    matchId: match._id,
    minutes: 6,
    reason: "Private note",
    expectedRevision: 0,
    expectedDeckCheck: {
      ...pairing,
      revisions: pairing.registrationIds.map((id) =>
        Number(registrationIds.indexOf(id) < submissions),
      ),
    },
  };
  return { t, owner, tournamentId, registrationIds, rows, pairing, grant };
}

test("only current boards reach the check and a correction invalidates both timer writes", async () => {
  const { t, owner, tournamentId, registrationIds, pairing, grant } =
    await fixture();
  const view = await owner.query(check, pairing);
  expect(view?.players.map((p) => p.list)).toEqual(
    pairing.registrationIds.map((id) =>
      boards(id === registrationIds[0] ? "Forest" : "Island"),
    ),
  );
  await owner.mutation(timer.setMatchTimeExtension, grant);
  await owner.mutation(decklists.correctDecklist, {
    registrationId: registrationIds[0],
    expectedRevision: 1,
    ...boards("Plains"),
    reason: "Private correction",
  });
  const refreshed = await owner.query(check, pairing);
  expect(
    refreshed?.players.find((p) => p.registrationId === registrationIds[0]),
  ).toMatchObject({
    revision: 2,
    list: { ...boards("Plains"), corrected: true },
  });
  expect(JSON.stringify(refreshed)).not.toMatch(
    /Forest|Private|verdict|rawText|original/,
  );
  await expect(
    owner.mutation(timer.setMatchTimeExtension, {
      ...grant,
      minutes: 7,
      expectedRevision: 1,
    }),
  ).rejects.toThrow(/decklist changed/);
  await expect(
    owner.mutation(timer.clearMatchTimeExtension, {
      matchId: pairing.matchId,
      expectedRevision: 1,
      expectedDeckCheck: grant.expectedDeckCheck,
    }),
  ).rejects.toThrow(/decklist changed/);
  const player = t.withIdentity(playerIdentity(2));
  const match = await player.query(api.tournaments.player.getMyCurrentMatch, {
    tournamentId,
  });
  if (match.kind !== "match") throw Error("Expected a live pairing");
  expect(match.match.timeExtension).toEqual({
    extensionMs: 360000,
    overtimeCreditMs: 0,
  });
  expect(JSON.stringify(match)).not.toMatch(
    /Island|Plains|Private|maindeck|sideboard/,
  );
  expect(await player.query(check, pairing)).toBeNull();
  expect(await t.query(check, pairing)).toBeNull();
});

test("missing lists and paper exceptions stay distinct and do not block time", async () => {
  const { owner, registrationIds, pairing, grant } = await fixture(0);
  await owner.mutation(decklists.setDecklistException, {
    registrationId: registrationIds[0],
    expectedRevision: 0,
    exception: "paper",
  });
  const review = await owner.query(check, pairing);
  expect(
    review?.players.find((p) => p.registrationId === registrationIds[0]),
  ).toMatchObject({ list: null, exception: "paper", revision: 1 });
  const missing = review?.players.find(
    (p) => p.registrationId === registrationIds[1],
  );
  expect(missing?.list).toBeNull();
  expect(missing?.exception).toBeUndefined();
  await expect(
    owner.mutation(timer.setMatchTimeExtension, grant),
  ).rejects.toThrow(/decklist changed/);
  await owner.mutation(timer.setMatchTimeExtension, {
    ...grant,
    expectedDeckCheck: {
      ...pairing,
      revisions: review!.players.map((p) => p.revision),
    },
  });
});

test.each(["admin", "staff"] as const)(
  "%s access ends with membership",
  async (role) => {
    const { owner, t, pairing, grant } = await fixture();
    const [
      {
        organization: { _id: organizationId },
      },
    ] = await owner.query(api.organizations.listMine, {});
    const identity = playerIdentity(10);
    const member = t.withIdentity(identity);
    await member.mutation(api.organizations.createOrganizerOrganization, {
      name: "Other organization",
    });
    expect(await member.query(check, pairing)).toBeNull();
    await owner.mutation(api.organizations.inviteMember, {
      organizationId,
      role,
      email: identity.email,
    });
    await member.mutation(api.users.upsertMe, {});
    const { membership } = await member.query(api.organizations.getById, {
      organizationId,
    });
    expect((await member.query(check, pairing))?.players).toHaveLength(2);
    await member.mutation(timer.setMatchTimeExtension, grant);
    await rawSeed(t, "No membership removal mutation exists", (ctx) =>
      ctx.db.patch("organizationMemberships", membership._id, {
        status: "inactive",
      }),
    );
    expect(await member.query(check, pairing)).toBeNull();
    await expect(
      member.mutation(timer.setMatchTimeExtension, {
        ...grant,
        expectedRevision: 1,
        minutes: 8,
      }),
    ).rejects.toThrow(/Unauthorized/);
  },
);

test("unreleased pairings, byes, a different seat or table, and finished matches cannot be checked", async () => {
  const { owner, pairing, rows, grant } = await fixture(0, false, 3);
  const { roundId, matchId, registrationIds } = pairing;
  expect(await owner.query(check, pairing)).toBeNull();
  await owner.mutation(rounds.publishPairings, { roundId });
  expect(await owner.query(check, pairing)).not.toBeNull();
  const bye = rows.find((r) => r.players.length === 1)!;
  expect(
    await owner.query(check, { ...pairing, matchId: bye.match._id }),
  ).toBeNull();
  for (const changed of [
    { registrationIds: [...registrationIds].reverse() },
    { registrationIds: [registrationIds[0], bye.players[0].playerId] },
    { tableNumber: pairing.tableNumber + 1 },
  ]) {
    expect(await owner.query(check, { ...pairing, ...changed })).toBeNull();
    await expect(
      owner.mutation(timer.setMatchTimeExtension, {
        ...grant,
        expectedDeckCheck: { ...grant.expectedDeckCheck, ...changed },
      }),
    ).rejects.toThrow(/pairing changed/);
  }
  await owner.mutation(rounds.recordMatchResult, {
    matchId,
    playerOneRegistrationId: registrationIds[0],
    playerTwoRegistrationId: registrationIds[1],
    playerOneGameWins: 2,
    playerTwoGameWins: 0,
  });
  expect(await owner.query(check, pairing)).toBeNull();
  await expect(
    owner.mutation(timer.setMatchTimeExtension, grant),
  ).rejects.toThrow(/pairing changed/);
});

test("a replacement at the same table cannot inherit an open review", async () => {
  const { owner, tournamentId, pairing, grant } = await fixture();
  await owner.mutation(rounds.rewindLatestRound, { tournamentId });
  await owner.mutation(rounds.startTournament, { tournamentId });
  const round = await owner.query(rounds.getCurrentRound, { tournamentId });
  const [{ match }] = await owner.query(rounds.listRoundPairings, {
    roundId: round!._id,
  });
  expect(match.tableNumber).toBe(pairing.tableNumber);
  expect(await owner.query(check, pairing)).toBeNull();
  await expect(
    owner.mutation(timer.setMatchTimeExtension, grant),
  ).rejects.toThrow(/Match not found/);
  await expect(
    owner.mutation(timer.setMatchTimeExtension, {
      ...grant,
      matchId: match._id,
    }),
  ).rejects.toThrow(/pairing changed/);
});

test("a profile rename keeps the pairing and deck check on the same round name", async () => {
  const { t, owner, registrationIds, pairing } = await fixture();
  await t
    .withIdentity({ ...playerIdentity(1), name: "New name" })
    .mutation(api.users.upsertMe, {});
  const registrationId = registrationIds[0];
  expect(
    (
      await t.run((ctx) =>
        ctx.db.get("tournamentRegistrations", registrationId),
      )
    )?.playerName,
  ).toBe("New name");
  const view = await owner.query(check, {
    ...pairing,
    observation: "reopened",
  });
  expect(
    view?.players.find((p) => p.registrationId === registrationId),
  ).toMatchObject({ playerName: "Player 1", list: boards("Forest") });
});

test("after a fixed table swap only the published occupants receive the grant", async () => {
  const { owner, rows, pairing, grant } = await fixture(4, false, 4);
  const { roundId, tableNumber } = pairing;
  const moved = rows[1];
  await owner.mutation(api.tournaments.registrations.setFixedTable, {
    registrationId: moved.players[0].playerId,
    table: tableNumber,
    expectedTable: null,
  });
  await owner.mutation(rounds.publishPairings, { roundId });
  expect(await owner.query(check, pairing)).toBeNull();
  await expect(
    owner.mutation(timer.setMatchTimeExtension, grant),
  ).rejects.toThrow(/pairing changed/);
  const current = {
    roundId,
    tableNumber,
    matchId: moved.match._id,
    registrationIds: moved.players.map((p) => p.playerId),
  };
  const view = await owner.query(check, current);
  expect(view?.players.map((p) => p.registrationId)).toEqual(
    current.registrationIds,
  );
  expect(JSON.stringify(view)).not.toContain("fixedTable");
  await owner.mutation(timer.setMatchTimeExtension, {
    ...grant,
    matchId: current.matchId,
    expectedDeckCheck: {
      ...current,
      revisions: view!.players.map((p) => p.revision),
    },
  });
  const published = await owner.query(rounds.listRoundPairings, { roundId });
  expect(
    published.filter((r) => r.match.timeExtension).map((r) => r.match._id),
  ).toEqual([current.matchId]);
});

test("an active membership cannot keep private checks open during cleanup or archive", async () => {
  const { t, owner, tournamentId, pairing, grant } = await fixture();
  const {
    tournament: { organizationId },
  } = await owner.query(lifecycle.getTournamentSetup, { tournamentId });
  await rawSeed(t, "Pause deletion before its scheduled cleanup", (ctx) =>
    ctx.db.patch("tournaments", tournamentId, { pendingCleanup: "delete" }),
  );
  expect(await owner.query(check, pairing)).toBeNull();
  await expect(
    owner.mutation(timer.setMatchTimeExtension, grant),
  ).rejects.toThrow("deletion");
  await rawSeed(
    t,
    "Model archive with an active event and surviving membership",
    async (ctx) => {
      await ctx.db.patch("tournaments", tournamentId, {
        pendingCleanup: undefined,
      });
      await ctx.db.patch("organizations", organizationId, {
        status: "archived",
      });
    },
  );
  expect(await owner.query(check, pairing)).toBeNull();
  await expect(
    owner.mutation(timer.setMatchTimeExtension, grant),
  ).rejects.toThrow("Organization not found");
});

test("a mismatched list reference fails closed as a data error", async () => {
  const { t, owner, registrationIds, pairing } = await fixture();
  await rawSeed(
    t,
    "Break the atomic decklist stamp to exercise the invariant",
    (ctx) =>
      ctx.db.patch("tournamentRegistrations", registrationIds[0], {
        decklistId: undefined,
      }),
  );
  await expect(owner.query(check, pairing)).rejects.toThrow(
    "no longer matches",
  );
});

test("re-pairing a guest before publication keeps the exception on the replacement only", async () => {
  const t = createConvexTest();
  const owner = t.withIdentity(organizerIdentity);
  const {
    tournamentId,
    registrationIds: [player],
  } = await seedTournamentWithPlayers(t, {
    name: "Guest review",
    playerCount: 1,
    autoPublishPairings: false,
  });
  await owner.mutation(lifecycle.updateTournamentSetup, {
    tournamentId,
    decklistRequired: true,
  });
  const guest = await owner.mutation(api.tournaments.registrations.addGuest, {
    tournamentId,
    displayName: "Guest",
  });
  await owner.mutation(decklists.setDecklistException, {
    registrationId: guest,
    expectedRevision: 0,
    exception: "guest",
  });
  const roundId = await owner.mutation(rounds.startTournament, {
    tournamentId,
  });
  const [first] = await owner.query(rounds.listRoundPairings, { roundId });
  await owner.mutation(rounds.breakPairing, { matchId: first.match._id });
  const matchId = await owner.mutation(rounds.pairPlayers, {
    roundId,
    playerOneRegistrationId: guest,
    playerTwoRegistrationId: player,
  });
  await owner.mutation(rounds.publishPairings, { roundId });
  const [published] = await owner.query(rounds.listRoundPairings, { roundId });
  const pairing = {
    matchId,
    roundId,
    tableNumber: published.match.tableNumber!,
    registrationIds: published.players.map((p) => p.playerId),
  };
  expect(
    await owner.query(check, { ...pairing, matchId: first.match._id }),
  ).toBeNull();
  const review = await owner.query(check, pairing);
  expect(review?.players.find((p) => p.registrationId === guest)).toMatchObject(
    { list: null, exception: "guest" },
  );
});
