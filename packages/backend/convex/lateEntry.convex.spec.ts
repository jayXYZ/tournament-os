import { expect, test } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { createEntryOrder } from "./model/payments";
import { standingsInRankOrder } from "./model/standings";
import {
  organizerDrop,
  organizerIdentity,
  playerIdentity,
  playOutCurrentRound,
  rawSeed,
  seedTournamentWithPlayers,
  playerStandings,
} from "./specHelpers";
import {
  createConvexTest,
  expectStandingsMatchOracle,
} from "./specHelpers.runtime";

const {
  registrations: roster,
  rounds,
  lifecycle,
  player,
  publicResults,
} = api.tournaments;
const arrival = { displayName: "Late Guest", email: playerIdentity(50).email };
const reason = "Travel delay";
async function field(
  playerCount = 4,
  phases?: Parameters<typeof seedTournamentWithPlayers>[1]["phases"],
) {
  const t = createConvexTest(true);
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Swiss",
    playerCount,
    autoPublishPairings: false,
    phases,
  });
  const owner = t.withIdentity(organizerIdentity);
  const args = { tournamentId };
  const start = () => owner.mutation(rounds.startTournament, args);
  const next = () => owner.mutation(rounds.generateNextRound, args);
  const rewind = () => owner.mutation(rounds.rewindLatestRound, args);
  const complete = () => playOutCurrentRound(t, tournamentId);
  const preview = (
    candidate: { displayName: string; email?: string } = arrival,
  ) => owner.query(roster.previewLateEntry, { ...args, player: candidate });
  const admit = async (
    candidate: { displayName: string; email?: string } = arrival,
  ) => {
    const result = await owner.mutation(roster.admitLatePlayer, {
      ...args,
      player: candidate,
      reason,
      expected: await preview(candidate),
    });
    if (result.kind !== "admitted")
      throw new Error("Unexpected preview change");
    return result.registrationId;
  };
  const standings = (roundId: Id<"tournamentRounds">) =>
    t.run((ctx) => standingsInRankOrder(ctx, roundId));
  const oracle = (
    id: Id<"tournamentRounds">,
    n: number,
    assertRankOrder = true,
  ) => expectStandingsMatchOracle(t, tournamentId, id, n, { assertRankOrder });
  const sheet = (roundId: Id<"tournamentRounds">) =>
    owner.query(rounds.getRoundPrint, {
      ...args,
      roundId,
      kind: "pairings",
      requestKey: "test",
    });
  return {
    t,
    owner,
    args,
    registrationIds,
    start,
    complete,
    next,
    rewind,
    preview,
    admit,
    standings,
    oracle,
    sheet,
  };
}

test.each([1, 3, 5] as const)(
  "best of %i keeps the missed loss out of both opponent feeds and the cut uses exact ranks",
  async (bestOf) => {
    const { owner, start, complete, next, preview, admit, oracle, standings } =
      await field(3, [
        {
          phaseOrder: 1,
          phaseRoundMode: "fixed",
          phaseTotalRounds: 2,
          bestOf,
          phaseCutoff: { kind: "top_X_players", playerCount: 2 },
        },
        {
          phaseOrder: 2,
          phaseType: "single_elimination",
          phaseRoundMode: "dynamic",
        },
      ]);
    const first = await start();
    const original = await owner.query(rounds.listRoundPairings, {
      roundId: first,
    });
    const bye = original.find((m) => m.players.length === 1)!.players[0]
      .playerId;
    await complete();
    const wins = (bestOf + 1) / 2;
    expect(await preview()).toMatchObject({
      gameLossesPerRound: wins,
      rounds: [{ state: "completed" }],
    });
    const late = await admit();
    await oracle(first, 1);
    expect(
      (await standings(first)).find((r) => r.playerId === late),
    ).toMatchObject({
      matchLosses: 1,
      gameLosses: wins,
      matchPoints: 0,
      gameDraws: 0,
      byeCount: 0,
      opponentIds: [],
    });
    const roundId = await next();
    await expect(preview()).rejects.toThrow("closed");
    // Give the late entrant an opponent with no previous opponent, so the
    // two feed percentages can be observed directly, without averaging.
    const generated = await owner.query(rounds.listRoundPairings, { roundId });
    expect(
      generated.flatMap((m) => m.players.map((p) => p.playerId)),
    ).toContain(late);
    for (const { match } of generated)
      await owner.mutation(rounds.breakPairing, { matchId: match._id });
    const rest = generated
      .flatMap((m) => m.players.map((p) => p.playerId))
      .filter((id) => id !== late && id !== bye);
    const matchId = await owner.mutation(rounds.pairPlayers, {
      roundId,
      playerOneRegistrationId: late,
      playerTwoRegistrationId: bye,
    });
    await owner.mutation(rounds.pairPlayers, {
      roundId,
      playerOneRegistrationId: rest[0],
      playerTwoRegistrationId: rest[1],
    });
    await owner.mutation(rounds.recordMatchResult, {
      matchId,
      playerOneRegistrationId: late,
      playerTwoRegistrationId: bye,
      playerOneGameWins: wins,
      playerTwoGameWins: 0,
    });
    await complete();
    await oracle(roundId, 2);
    const ranked = await standings(roundId);
    expect(ranked.find((r) => r.playerId === late)).toMatchObject({
      matchPoints: 3,
      matchWins: 1,
      matchLosses: 1,
      gameWinPct: 0.5,
      opponentIds: [bye],
    });
    expect(ranked.find((r) => r.playerId === bye)).toMatchObject({
      opponentMatchWinPct: 1,
      opponentGameWinPct: 1,
    });
    const final = await next();
    await expect(preview()).rejects.toThrow("closed");
    const bracket = await owner.query(rounds.listRoundPairings, {
      roundId: final,
    });
    expect(new Set(bracket[0].players.map((p) => p.playerId))).toEqual(
      new Set(ranked.slice(0, 2).map((r) => r.playerId)),
    );
    await complete();
    await oracle(final, 3, false);
  },
);

test("held and published entries leave all tables, slips, manual pairing and release gates intact through Claim", async () => {
  const {
    t,
    owner,
    args,
    start,
    complete,
    next,
    preview,
    admit,
    standings,
    oracle,
    sheet,
    registrationIds,
  } = await field();
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...args,
    decklistRequired: true,
  });
  const first = await start();
  await complete();
  const roundId = await next();
  const before = await sheet(roundId);
  expect(before).toMatchObject({ held: true, tables: expect.any(Array) });
  const {
    tournament: { publicCode },
  } = await owner.query(lifecycle.getTournamentSetup, args);
  const publicRead = () =>
    t.query(publicResults.getPublicMatches, { publicCode });
  const released = await publicRead();
  const review = await preview();
  expect(review).toMatchObject({
    seatsRemaining: 12,
    reviewDecklist: true,
    rounds: [{ state: "completed" }, { state: "held" }],
  });
  const late = await admit();
  expect(
    await owner.query(api.tournaments.decklists.listMissingDecklists, args),
  ).toContainEqual({ registrationId: late, playerName: arrival.displayName });
  await oracle(first, 1);
  expect(
    (await standings(first)).find((r) => r.playerId === late),
  ).toMatchObject({ matchLosses: 1, gameLosses: 2 });
  expect(await sheet(roundId)).toEqual(before);
  expect(await publicRead()).toEqual(released);
  expect(await owner.query(rounds.listUnpairedPlayers, { roundId })).toEqual(
    [],
  );
  await expect(
    owner.mutation(rounds.assignBye, { roundId, registrationId: late }),
  ).rejects.toThrow("missed");
  await expect(
    owner.mutation(rounds.pairPlayers, {
      roundId,
      playerOneRegistrationId: late,
      playerTwoRegistrationId: registrationIds[0],
    }),
  ).rejects.toThrow("missed");
  const entrant = t.withIdentity(playerIdentity(50));
  await entrant.mutation(api.users.upsertMe, {});
  expect(await entrant.query(player.getMyCurrentMatch, args)).toMatchObject({
    kind: "no_match",
    firstEligibleRound: 3,
    dropToken: expect.any(String),
  });
  const history = () => entrant.query(player.getMyMatchHistory, args);
  expect(await history()).toMatchObject([
    {
      roundNumber: 1,
      missedRound: true,
      isBye: false,
      opponentName: null,
      myGameWins: 0,
      myGameLosses: 2,
      myGameDraws: 0,
      result: "loss",
    },
  ]);
  expect(await entrant.query(roster.getMyRegistration, args)).toMatchObject({
    _id: late,
    entryFeeExempt: true,
    // The Claim replaces the typed name with the account's.
    playerName: playerIdentity(50).name,
  });
  expect(
    JSON.stringify([
      await history(),
      await entrant.query(roster.getMyRegistration, args),
      await playerStandings(entrant, args),
      await publicRead(),
      before,
    ]),
  ).not.toContain(reason);
  await owner.mutation(rounds.publishPairings, { roundId });
  expect(await history()).toHaveLength(2);
  expect(await entrant.query(player.getMyCurrentMatch, args)).toMatchObject({
    kind: "no_match",
    firstEligibleRound: 3,
  });
  const published = await sheet(roundId);
  const second = await admit({ displayName: "Walk up" });
  expect(await sheet(roundId)).toEqual(published);
  await complete();
  await oracle(roundId, 2);
  for (const id of [late, second])
    expect(
      (await standings(roundId)).find((r) => r.playerId === id),
    ).toMatchObject({
      matchLosses: 2,
      gameLosses: 4,
      byeCount: 0,
      opponentIds: [],
    });
  const third = await next();
  const players = (
    await owner.query(rounds.listRoundPairings, { roundId: third })
  ).flatMap((m) => m.players.map((p) => p.playerId));
  expect(players).toEqual(expect.arrayContaining([late, second]));
  await complete();
  await owner.mutation(lifecycle.completeTournament, args);
  const me = await entrant.query(api.users.me, {});
  const log = await t.query(api.users.getPublicPlayerTournamentLog, {
    ...args,
    publicCode: String(me!.publicCode),
  });
  expect(log?.slice(0, 2)).toMatchObject([
    { missedRound: true, result: "loss" },
    { missedRound: true, result: "loss" },
  ]);
  expect(JSON.stringify(log)).not.toMatch(/Travel delay|@|roundId|resultKind/);
  const events = (
    await owner.query(api.tournaments.auditLog.listAuditEvents, {
      ...args,
      paginationOpts: { cursor: null, numItems: 50 },
    })
  ).page.filter((row) => row.event.type === "player_admitted_late");
  expect(events).toHaveLength(2);
  expect(events[1]).toMatchObject({
    actorRole: "organizer",
    event: {
      reason,
      by: "email",
      missed: { roundIds: [first, roundId], gameLossesPerRound: 2 },
    },
  });
});

test("rewind drops only the deleted miss and restores a previously older standings snapshot", async () => {
  const { t, owner, start, complete, next, rewind, admit, standings, oracle } =
    await field(4, [
      { phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 4 },
    ]);
  const first = await start();
  await complete();
  const second = await next();
  await complete();
  await next();
  const late = await admit();
  await oracle(second, 2);
  expect(await rewind()).toBe(second);
  expect(
    (await t.run((ctx) => ctx.db.get("tournamentRegistrations", late)))
      ?.lateEntry?.roundIds,
  ).toEqual([first, second]);
  await oracle(first, 1);
  expect(await standings(second)).toEqual([]);
  await complete();
  await oracle(second, 2);
  const replacement = await next();
  const paired = (
    await owner.query(rounds.listRoundPairings, { roundId: replacement })
  ).flatMap((m) => m.players);
  expect(paired.filter((p) => p.playerId === late)).toHaveLength(1);
  await complete();
  await oracle(replacement, 3);
});

test("frozen check-in resumes on a round-one rewind and the admitted seat survives", async () => {
  const { t, owner, args, registrationIds, start, rewind, admit } =
    await field();
  await owner.mutation(roster.setCheckInEnabled, { ...args, enabled: true });
  const record = (registrationId: Id<"tournamentRegistrations">) =>
    owner.mutation(roster.setAttendance, {
      ...args,
      registrationId,
      decision: { kind: "checked_in" },
      expectedRevision: 0,
    });
  for (const id of registrationIds) await record(id);
  await start();
  const summary = await owner.query(roster.getAttendance, args);
  const late = await admit();
  expect(await owner.query(roster.getAttendance, args)).toEqual(summary);
  await expect(record(late)).rejects.toThrow("closed");
  await rewind();
  const row = await t.run((ctx) => ctx.db.get("tournamentRegistrations", late));
  expect(row?.lateEntry).toBeUndefined();
  expect(row).toMatchObject({
    participationStatus: "active",
    entryStatus: "confirmed",
  });
  expect(await owner.query(roster.getAttendance, args)).toMatchObject({
    checkedIn: 4,
    awaiting: 1,
  });
  await expect(start()).rejects.toThrow("awaiting check-in");
  await record(late);
  await start();
});

test("manual edits, advancement and replacement of the same round require fresh confirmation", async () => {
  const { owner, args, start, complete, next, rewind, preview, t } =
    await field();
  const roundId = await start();
  const expected = await preview();
  const confirm = () =>
    owner.mutation(roster.admitLatePlayer, {
      ...args,
      player: arrival,
      expected,
      reason,
    });
  const [pair] = await owner.query(rounds.listRoundPairings, { roundId });
  await owner.mutation(rounds.breakPairing, { matchId: pair.match._id });
  expect(await confirm()).toMatchObject({
    kind: "changed",
    preview: { rounds: [{ revision: 1 }] },
  });
  await rewind();
  await start();
  expect(await confirm()).toMatchObject({ kind: "changed" });
  await complete();
  await next();
  expect(await confirm()).toMatchObject({
    kind: "changed",
    preview: { rounds: [{ state: "completed" }, { state: "held" }] },
  });
  expect(
    await t.run((ctx) =>
      ctx.db
        .query("participants")
        .withIndex("by_contactEmail", (q) =>
          q.eq("contactEmail", arrival.email),
        )
        .unique(),
    ),
  ).toBeNull();
});

test.each(["owner", "staff", "admin"] as const)(
  "%s access, outsider, pending and stale membership",
  async (role) => {
    const { owner, args, t, start, preview } = await field();
    await start();
    const staff = t.withIdentity(playerIdentity(19));
    const userId = await staff.mutation(api.users.upsertMe, {});
    const {
      tournament: { organizationId },
    } = await owner.query(lifecycle.getTournamentSetup, args);
    const read = () =>
      staff.query(roster.previewLateEntry, { ...args, player: arrival });
    const expected = await preview();
    const write = () =>
      staff.mutation(roster.admitLatePlayer, {
        ...args,
        player: arrival,
        expected,
        reason,
      });
    await expect(read()).rejects.toThrow("Unauthorized");
    await expect(write()).rejects.toThrow("Unauthorized");
    const id = await rawSeed(
      t,
      "Set membership without sending an invitation",
      (ctx) =>
        ctx.db.insert("organizationMemberships", {
          userId,
          organizationId,
          role,
          status: "pending",
          updatedAt: Date.now(),
        }),
    );
    await expect(read()).rejects.toThrow("Unauthorized");
    await rawSeed(t, "Accept membership locally", (ctx) =>
      ctx.db.patch("organizationMemberships", id, { status: "active" }),
    );
    expect(await read()).toEqual(expected);
    await rawSeed(t, "Revoke access with the form open", (ctx) =>
      ctx.db.patch("organizationMemberships", id, { status: "inactive" }),
    );
    await expect(write()).rejects.toThrow("Unauthorized");
    await rawSeed(t, "Restore membership", (ctx) =>
      ctx.db.patch("organizationMemberships", id, { status: "active" }),
    );
    expect(await write()).toMatchObject({ kind: "admitted" });
  },
);

test("last seat and name-only duplicate confirmations serialize", async () => {
  const { owner, args, start, preview, t } = await field(15);
  await start();
  const expected = await preview();
  const write = () =>
    owner.mutation(roster.admitLatePlayer, {
      ...args,
      player: { displayName: "Walk up" },
      expected,
      reason,
    });
  const results = await Promise.allSettled([write(), write()]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(
    (await t.run((ctx) => ctx.db.get("tournaments", args.tournamentId)))
      ?.confirmedRegistrationCount,
  ).toBe(16);
  await expect(preview()).rejects.toThrow("capacity");
});

test("entry window, reason, duplicate identity, dropped player and closed registration guards", async () => {
  const { owner, args, t, registrationIds, start, preview, admit } =
    await field();
  await expect(preview()).rejects.toThrow("closed");
  await start();
  await expect(
    owner.mutation(roster.addGuest, { ...args, displayName: "Guest" }),
  ).rejects.toThrow("not open");
  await expect(
    t.withIdentity(playerIdentity(50)).mutation(roster.registerSelf, args),
  ).rejects.toThrow("not open");
  await expect(preview({ ...arrival, displayName: " " })).rejects.toThrow(
    "name",
  );
  await expect(
    preview({ ...arrival, displayName: arrival.email }),
  ).rejects.toThrow("name");
  await expect(
    preview({ ...arrival, email: playerIdentity(1).email }),
  ).rejects.toThrow("already registered");
  await organizerDrop(owner, registrationIds[0]);
  await expect(
    admit({ ...arrival, email: playerIdentity(1).email }),
  ).rejects.toThrow("Reinstate");
  const expected = await preview();
  await expect(
    owner.mutation(roster.admitLatePlayer, {
      ...args,
      player: arrival,
      expected,
      reason: " ",
    }),
  ).rejects.toThrow("reason");
  await admit();
  await expect(admit()).rejects.toThrow("already registered");
  await owner.mutation(lifecycle.cancelTournament, args);
  await expect(preview()).rejects.toThrow("closed");
});

test("bracket first is never open", async () => {
  const { start, preview } = await field(4, [
    {
      phaseOrder: 1,
      phaseType: "single_elimination",
      phaseRoundMode: "dynamic",
    },
  ]);
  await start();
  await expect(preview()).rejects.toThrow("closed");
});

test("a cancelled row re-enters under its account name without changing historical print numbers", async () => {
  const { args, t, owner, start, preview, admit, sheet, registrationIds } =
    await field(5);
  await t
    .withIdentity(playerIdentity(1))
    .mutation(roster.cancelMyRegistration, args);
  await expect(
    t.withIdentity(organizerIdentity).mutation(roster.reinstateRegistration, {
      registrationId: registrationIds[0],
      expectedEffect: "reinstate",
    }),
  ).rejects.toThrow("cannot be reinstated");
  const roundId = await start();
  const original = await sheet(roundId);
  const player = { ...arrival, email: playerIdentity(1).email };
  const changed = await owner.mutation(roster.admitLatePlayer, {
    ...args,
    player,
    expected: await preview(arrival),
    reason,
  });
  expect(changed).toMatchObject({
    kind: "changed",
    preview: {
      reusedRegistrationId: registrationIds[0],
      accountName: playerIdentity(1).name,
    },
  });
  const late = await admit(player);
  expect(late).toBe(registrationIds[0]);
  expect(await sheet(roundId)).toEqual(original);
  expect(
    await t.run((ctx) => ctx.db.get("tournamentRegistrations", late)),
  ).toMatchObject({
    playerName: playerIdentity(1).name,
    entryFeeExempt: true,
  });
});

test("payment and application guards survive the override while new seats stay exempt", async () => {
  const { t, owner, args, start, admit, preview, registrationIds } =
    await field(5);
  await t
    .withIdentity(playerIdentity(1))
    .mutation(roster.cancelMyRegistration, args);
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...args,
    registrationRequiresApproval: true,
  });
  for (const number of [10, 11, 12]) {
    const registrationId = await t
      .withIdentity(playerIdentity(number))
      .mutation(roster.registerSelf, args);
    if (number === 10)
      await owner.mutation(roster.waitlistRegistration, { registrationId });
    if (number === 11)
      await owner.mutation(roster.rejectRegistration, { registrationId });
  }
  await start();
  for (const number of [10, 11, 12])
    await expect(
      preview({ ...arrival, email: playerIdentity(number).email }),
    ).rejects.toThrow(/waitlist|rejected|pending/);
  await rawSeed(
    t,
    "Model an unresolved checkout on an old cancelled entry without Stripe",
    async (ctx) => {
      await ctx.db.patch("tournaments", args.tournamentId, {
        entryFeeCents: 2000,
      });
      const event = (await ctx.db.get("tournaments", args.tournamentId))!;
      const registration = (await ctx.db.get(
        "tournamentRegistrations",
        registrationIds[0],
      ))!;
      await createEntryOrder(ctx, {
        owner: { kind: "tournament", event },
        registration,
        purpose: "registration",
      });
    },
  );
  await expect(
    preview({ ...arrival, email: playerIdentity(1).email }),
  ).rejects.toThrow("payment");
  const late = await admit();
  expect(
    await t.run((ctx) => ctx.db.get("tournamentRegistrations", late)),
  ).toMatchObject({
    entryFeeExempt: true,
  });
  expect(
    await t.run((ctx) =>
      ctx.db
        .query("paymentOrders")
        .withIndex("by_registrationId", (q) => q.eq("registrationId", late))
        .first(),
    ),
  ).toBeNull();
});

test("a miss leaves the bye available and re-opening round one preserves the first loss", async () => {
  const {
    owner,
    args,
    start,
    complete,
    next,
    rewind,
    admit,
    t,
    oracle,
    standings,
  } = await field();
  const first = await start();
  await complete();
  await next();
  const late = await admit({ displayName: "Walk up" });
  expect(await rewind()).toBe(first);
  expect(
    (await t.run((ctx) => ctx.db.get("tournamentRegistrations", late)))
      ?.lateEntry?.roundIds,
  ).toEqual([first]);
  await complete();
  await oracle(first, 1);
  const roundId = await next();
  const matches = await owner.query(rounds.listRoundPairings, { roundId });
  if (
    !matches.find(
      (m) => m.players.length === 1 && m.players[0].playerId === late,
    )
  ) {
    for (const { match } of matches)
      await owner.mutation(rounds.breakPairing, { matchId: match._id });
    await owner.mutation(rounds.assignBye, { roundId, registrationId: late });
    const others = matches
      .flatMap((m) => m.players.map((p) => p.playerId))
      .filter((id) => id !== late);
    for (let i = 0; i < others.length; i += 2)
      await owner.mutation(rounds.pairPlayers, {
        roundId,
        playerOneRegistrationId: others[i],
        playerTwoRegistrationId: others[i + 1],
      });
  }
  await complete();
  await oracle(roundId, 2);
  expect(
    (await standings(roundId)).find((r) => r.playerId === late),
  ).toMatchObject({
    byeCount: 1,
    matchPoints: 3,
    matchLosses: 1,
    gameWinPct: 0.5,
    opponentIds: [],
  });
  await next();
  await complete();
  await owner.mutation(lifecycle.completeTournament, args);
  await expect(owner.query(roster.getLateEntrySeats, args)).resolves.toBeNull();
});

test("the held first round completes without assigning a table and the next pairing races admission", async () => {
  const {
    t,
    owner,
    args,
    start,
    complete,
    next,
    admit,
    preview,
    oracle,
    standings,
  } = await field();
  const first = await start();
  const late = await admit();
  await complete();
  await oracle(first, 1);
  expect(
    (await standings(first)).find((row) => row.playerId === late),
  ).toMatchObject({ matchLosses: 1 });
  const candidate = { displayName: "Second guest" };
  const expected = await preview(candidate);
  const [roundId, result] = await Promise.all([
    next(),
    owner.mutation(roster.admitLatePlayer, {
      ...args,
      player: candidate,
      expected,
      reason,
    }),
  ]);
  if (result.kind === "changed") {
    expect(result.preview.rounds.at(-1)?.roundId).toBe(roundId);
    expect(
      (await t.run((ctx) => ctx.db.get("tournaments", args.tournamentId)))
        ?.confirmedRegistrationCount,
    ).toBe(5);
  } else {
    const paired = await owner.query(rounds.listRoundPairings, { roundId });
    expect(paired.flatMap((m) => m.players.map((p) => p.playerId))).toContain(
      result.registrationId,
    );
  }
});

test("identical name-only requests cannot consume two available seats from one preview", async () => {
  const { owner, args, start, preview, t } = await field();
  await start();
  const candidate = { displayName: "New guest" };
  const expected = await preview(candidate);
  const confirm = () =>
    owner.mutation(roster.admitLatePlayer, {
      ...args,
      player: candidate,
      expected,
      reason,
    });
  const results = await Promise.all([confirm(), confirm()]);
  expect(results.map((result) => result.kind).sort()).toEqual([
    "admitted",
    "changed",
  ]);
  expect(
    (await t.run((ctx) => ctx.db.get("tournaments", args.tournamentId)))
      ?.confirmedRegistrationCount,
  ).toBe(5);
});

test("reinstating a dropped late entrant preserves the seat, loss and manual pairing exclusion", async () => {
  const { owner, args, start, admit, complete, standings } = await field();
  const roundId = await start();
  const registrationId = await admit();
  await organizerDrop(owner, registrationId);
  const rows = await owner.query(roster.searchRegistrations, {
    ...args,
    search: arrival.displayName,
  });
  expect(rows).toMatchObject([
    {
      canReinstate: true,
      registration: { _id: registrationId, lateEntry: { roundIds: [roundId] } },
    },
  ]);
  await owner.mutation(roster.reinstateRegistration, {
    registrationId,
    expectedEffect: "reinstate",
    expectedReinstateVersion: rows[0].reinstateVersion,
  });
  expect(await owner.query(rounds.listUnpairedPlayers, { roundId })).toEqual(
    [],
  );
  await complete();
  expect(
    (await standings(roundId)).find((r) => r.playerId === registrationId),
  ).toMatchObject({ matchLosses: 1, participationStatus: "active" });
});
