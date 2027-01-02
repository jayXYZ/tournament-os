import { expect, test } from "vitest";
import { fixtureRelease, fixtureRows } from "../../shared/src/decklist.fixture";
import { cardEntries } from "./model/scryfall";
import { adjudicate } from "./adjudicationFixtures.runtime";
import { api, internal } from "./_generated/api";
import {
  matchForPlayer,
  opponentNumber,
  outsiderNumber,
  reviewAndDrop,
  organizerIdentity,
  playerIdentity,
  playOutCurrentRound,
  rawSeed,
  seedTournamentWithPlayers,
  playerStandings,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const { decklists, lifecycle, rounds, invites } = api.tournaments;
const { listPublicDecklists: directory, getPublicDecklist: detail } =
  api.tournaments.publicResults;
const boards = (name: string, quantity = 60) => ({
  maindeck: [{ name, quantity }],
  sideboard: [],
});

async function field(
  settings: {
    decklistPublication?: "start" | "private";
    reviewStandings?: boolean;
    decklistAudience?: "registered" | "event";
    format?: "sealed" | "modern";
    enforceDecklistLegality?: boolean;
  } = {},
  playerCount = 8,
) {
  const t = createConvexTest(true);
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Decklist Cup",
    playerCount,
    autoPublishPairings: false,
    phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 1 }],
  });
  await rawSeed(
    t,
    "Use the fixed paper catalog without fetching live data",
    async (ctx) => {
      await ctx.db.insert("cardReleases", {
        version: fixtureRelease.version,
        generation: 1,
        source: "fixture",
        counts: [],
        updatedAt: Date.now(),
      });
      for (const entry of cardEntries(fixtureRows)) {
        await ctx.db.insert("cardEntries", { ...entry, generation: 1 });
      }
    },
  );
  const staff = t.withIdentity(organizerIdentity);
  const player = (n: number) => t.withIdentity(playerIdentity(n));
  const args = { tournamentId };
  await staff.mutation(lifecycle.updateTournamentSetup, {
    ...args,
    decklistRequired: true,
    ...settings,
  });
  const { tournament } = await staff.query(lifecycle.getTournamentSetup, args);
  const event = { publicCode: tournament.publicCode };
  const save = (n: number, name = "Island", quantity = 60) =>
    player(n).mutation(decklists.submitMyDecklist, {
      ...args,
      expectedRevision: 0,
      ...boards(name, quantity),
    });
  return { t, staff, player, args, event, registrationIds, save };
}

test("only completion releases the last accepted submission by default", async () => {
  const { t, staff, player, args, event, save } = await field();
  const id = await save(1);
  const replace = {
    ...args,
    expectedRevision: 1,
    ...boards("Forest"),
    deckName: "private",
    rawText: "60 Forest (SET) 123",
  };
  expect(await player(1).mutation(decklists.submitMyDecklist, replace)).toBe(
    id,
  );
  await expect(
    player(1).mutation(decklists.submitMyDecklist, {
      ...args,
      expectedRevision: 2,
      ...boards("Island", 1),
    }),
  ).rejects.toThrow();
  const roundId = await staff.mutation(rounds.startTournament, args);
  expect(await t.query(directory, event)).toBeNull();
  await staff.mutation(rounds.publishPairings, { roundId });
  await playOutCurrentRound(t, args.tournamentId);
  expect(await t.query(directory, event)).toBeNull();
  await staff.mutation(lifecycle.completeTournament, args);
  const rows = await t.query(directory, event);
  expect(rows).toEqual([{ code: expect.any(String), name: "Player 1" }]);
  expect(await t.query(detail, { ...event, code: rows![0].code })).toEqual({
    name: "Player 1",
    ...boards("Forest"),
  });
  expect(await t.query(directory, event)).toEqual(rows);
});

test("published lists carry a username and never the real name, which organizers see", async () => {
  const { t, staff, player, args, event, registrationIds, save } = await field({
    decklistPublication: "start",
  });
  await player(1).mutation(api.users.savePlayerNames, {
    username: "Nightfall",
    firstName: "Jane",
    lastName: "Doe",
    listedAs: "username",
  });
  await save(1);
  await staff.mutation(rounds.startTournament, args);
  const rows = (await t.query(directory, event))!;
  expect(rows).toEqual([{ code: expect.any(String), name: "Nightfall" }]);
  expect(await t.query(detail, { ...event, code: rows[0].code })).toEqual({
    name: "Nightfall",
    ...boards("Island"),
  });
  const reviewed = await staff.query(decklists.getDecklistForRegistration, {
    registrationId: registrationIds[0],
    now: Date.now(),
  });
  expect(JSON.stringify(reviewed)).toContain("Jane Doe (Nightfall)");
});

test("held start locks edits, corrections replace what readers see and rewind revokes direct links", async () => {
  const { t, staff, player, args, event, registrationIds, save } = await field({
    decklistPublication: "start",
  });
  await save(1);
  await staff.mutation(rounds.startTournament, args);
  const [row] = (await t.query(directory, event))!;
  const link = { ...event, code: row.code };
  expect(await t.query(detail, link)).toEqual({
    name: "Player 1",
    ...boards("Island"),
  });
  await expect(
    player(1).mutation(decklists.submitMyDecklist, {
      ...args,
      ...boards("Mountain"),
      expectedRevision: 1,
    }),
  ).rejects.toThrow(/closed/);
  const registrationId = registrationIds[0];
  const correction = {
    registrationId,
    expectedRevision: 1,
    reason: "private note",
    deckName: "private deck",
    maindeck: boards("Forest").maindeck,
    sideboard: [
      { name: "Dain Ironfoot", quantity: 1 },
      { name: "Dáin Ironfoot", quantity: 2 },
    ],
  };
  await staff.mutation(decklists.correctDecklist, correction);
  const corrected = {
    name: "Player 1",
    ...boards("Forest"),
    sideboard: [{ name: "Dáin Ironfoot", quantity: 3 }],
  };
  expect(await t.query(detail, link)).toEqual(corrected);
  expect(
    await staff.query(decklists.getDecklistForRegistration, {
      registrationId,
      now: Date.now(),
    }),
  ).toMatchObject({
    original: boards("Island"),
    correctionReason: "private note",
  });
  await staff.mutation(rounds.rewindLatestRound, args);
  expect(await t.query(directory, { ...event, search: "Player" })).toBeNull();
  expect(await t.query(detail, link)).toBeNull();
  await staff.mutation(rounds.startTournament, args);
  expect(await t.query(detail, link)).toEqual(corrected);
  await staff.mutation(lifecycle.cancelTournament, args);
  expect(await t.query(detail, link)).toEqual(corrected);
});

test("Limited pool review allows recognized cards only, with no search by private labels", async () => {
  const { t, staff, args, event, registrationIds, save, player } = await field({
    format: "sealed",
    decklistPublication: "start",
    enforceDecklistLegality: false,
  });
  for (const n of [1, 2, 3, 4]) await save(n, "Island", 40);
  await save(5, "Island", 39);
  await player(6).mutation(decklists.submitMyDecklist, {
    ...args,
    expectedRevision: 0,
    ...boards("Island", 40),
    sideboard: [{ name: "Personal note", quantity: 1 }],
  });
  await staff.mutation(decklists.setDecklistException, {
    registrationId: registrationIds[6],
    expectedRevision: 0,
    exception: "paper",
  });
  await staff.mutation(rounds.startTournament, args);
  const initial = (await t.query(directory, event))!;
  expect(initial.map((row) => row.name)).toEqual([
    "Player 1",
    "Player 2",
    "Player 3",
    "Player 4",
  ]);
  await rawSeed(
    t,
    "Compare competitive states, a private name stamp and catalog removal in the same held round",
    async (ctx) => {
      await ctx.db.patch("tournamentRegistrations", registrationIds[0], {
        participationStatus: "dropped",
      });
      await ctx.db.patch("tournamentRegistrations", registrationIds[1], {
        participationStatus: "eliminated",
      });
      await ctx.db.patch("tournamentRegistrations", registrationIds[2], {
        participationStatus: "disqualified",
      });
      await ctx.db.patch("tournamentRegistrations", registrationIds[3], {
        playerName: "hidden@example.test",
      });
      const catalog = await ctx.db.query("cardReleases").unique();
      await ctx.db.delete("cardReleases", catalog!._id);
    },
  );
  expect(await t.query(directory, event)).toEqual([
    initial[0],
    initial[1],
    { code: initial[3].code, name: "Unnamed player" },
  ]);
  expect(await t.query(directory, { ...event, search: "hidden" })).toEqual([]);
  expect(await t.query(directory, { ...event, search: "  pLaYer 2 " })).toEqual(
    [initial[1]],
  );
  expect(await t.query(detail, { ...event, code: initial[2].code })).toBeNull();
  expect(await t.query(detail, { ...event, code: initial[3].code })).toEqual({
    name: "Unnamed player",
    ...boards("Island", 40),
  });
  await staff.mutation(decklists.correctDecklist, {
    registrationId: registrationIds[3],
    expectedRevision: 1,
    reason: "New list",
    ...boards("Forest", 40),
  });
  expect(await t.query(detail, { ...event, code: initial[3].code })).toBeNull();
  expect(await t.query(directory, event)).toEqual(initial.slice(0, 2));
});

test.each(["registered", "event"] as const)(
  "private event with %s audience rechecks direct and search access",
  async (decklistAudience) => {
    const { t, staff, args, event, registrationIds, save, player } =
      await field({ decklistPublication: "start", decklistAudience });
    await save(1);
    await staff.mutation(lifecycle.updateTournamentVisibility, {
      ...args,
      visibility: "private",
    });
    const inviteCode = await staff.mutation(invites.regenerateInviteLink, args);
    await staff.mutation(rounds.startTournament, args);
    const rows = await player(2).query(directory, event);
    const code = rows![0].code;
    expect(await t.query(directory, event)).toBeNull();
    expect(await t.query(detail, { ...event, code })).toBeNull();
    const link = { ...event, inviteCode };
    const allowed = decklistAudience === "event";
    for (const viewer of [t, staff, player(9)]) {
      expect(
        await viewer.query(directory, { ...link, search: "player" }),
      ).toEqual(allowed ? rows : null);
      expect(await viewer.query(detail, { ...link, code })).toEqual(
        allowed ? { name: "Player 1", ...boards("Island") } : null,
      );
    }
    await staff.mutation(invites.disableInviteLink, args);
    expect(await t.query(detail, { ...link, code })).toBeNull();
    expect(await player(2).query(detail, { ...event, code })).not.toBeNull();
    await rawSeed(
      t,
      "Simulate access loss while a registered reader is open",
      (ctx) =>
        ctx.db.patch("tournamentRegistrations", registrationIds[1], {
          entryStatus: "cancelled",
          participationStatus: undefined,
        }),
    );
    expect(await player(2).query(directory, event)).toEqual(
      allowed ? rows : null,
    );
    expect(!!(await player(2).query(detail, { ...event, code }))).toBe(allowed);
  },
);

test.each(["cancelled", "private", "disabled"])(
  "%s does not start sharing",
  async (mode) => {
    const { t, staff, args, event, save, registrationIds } = await field(
      mode === "private" ? { decklistPublication: "private" } : {},
    );
    await save(1);
    const code = await t.run(
      async (ctx) =>
        (await ctx.db.get("tournamentRegistrations", registrationIds[0]))!
          .decklistCode!,
    );
    if (mode === "disabled")
      await staff.mutation(lifecycle.updateTournamentSetup, {
        ...args,
        decklistRequired: false,
      });
    await staff.mutation(rounds.startTournament, args);
    if (mode === "cancelled")
      await staff.mutation(lifecycle.cancelTournament, args);
    else {
      await playOutCurrentRound(t, args.tournamentId);
      await staff.mutation(lifecycle.completeTournament, args);
    }
    expect(await t.query(directory, event)).toBeNull();
    expect(await t.query(detail, { ...event, code })).toBeNull();
  },
);

const { getMyCurrentMatch: current, getOpponentDecklist: readOpponent } =
  api.tournaments.player;

async function pair(
  settings: Parameters<typeof field>[0],
  privateEvent = false,
) {
  const setup = await field(settings, 4);
  const { t, staff, args, registrationIds, player } = setup;
  await player(1).mutation(decklists.submitMyDecklist, {
    ...args,
    expectedRevision: 0,
    ...boards("Island"),
    deckName: "Private title",
    rawText: "60 Island (SET) 123",
  });
  if (privateEvent) {
    await staff.mutation(lifecycle.updateTournamentVisibility, {
      ...args,
      visibility: "private",
    });
  }
  const roundId = await staff.mutation(rounds.startTournament, args);
  const match = await matchForPlayer(
    t,
    args.tournamentId,
    1,
    registrationIds[0],
  );
  const n = await opponentNumber(
    t,
    match._id,
    registrationIds[0],
    registrationIds,
  );
  const viewer = player(n);
  async function link() {
    const view = await viewer.query(current, args);
    return view.kind === "match" ? view.opponent?.decklist : undefined;
  }
  async function release() {
    await staff.mutation(rounds.publishPairings, { roundId });
    return await link();
  }
  return {
    ...setup,
    viewer,
    viewerId: registrationIds[n - 1],
    match,
    link,
    release,
  };
}

test.each(["event", "registered"] as const)(
  "private %s directory opens at start, match access needs the released seat and ends on rewind",
  async (decklistAudience) => {
    const {
      t,
      player,
      staff,
      args,
      event,
      viewer,
      registrationIds,
      match,
      release,
    } = await pair({ decklistPublication: "start", decklistAudience }, true);
    const inviteCode = await staff.mutation(invites.regenerateInviteLink, args);
    const [row] = (await viewer.query(directory, event))!;
    const expected = { name: "Player 1", ...boards("Island") };
    expect(await viewer.query(detail, { ...event, code: row.code })).toEqual(
      expected,
    );
    expect(await viewer.query(current, args)).toMatchObject({
      kind: "pairings_pending",
    });
    expect(
      await viewer.query(readOpponent, { matchId: match._id, token: row.code }),
    ).toBeNull();
    const link = (await release())!;
    expect(link).toEqual({ matchId: match._id, token: expect.any(String) });
    expect(await viewer.query(readOpponent, link)).toEqual(expected);
    expect(
      await viewer.query(readOpponent, { ...link, token: row.code }),
    ).toBeNull();
    expect(
      await t.query(detail, { ...event, inviteCode, code: row.code }),
    ).toEqual(decklistAudience === "event" ? expected : null);
    await staff.mutation(invites.disableInviteLink, args);
    expect(
      await t.query(detail, { ...event, inviteCode, code: row.code }),
    ).toBeNull();
    expect(await viewer.query(readOpponent, link)).toEqual(expected);
    const outsider = player(
      await outsiderNumber(t, match._id, registrationIds),
    );
    for (const reader of [t, staff, player(1), outsider, player(9)]) {
      expect(await reader.query(readOpponent, link)).toBeNull();
    }
    const reverse = await player(1).query(current, args);
    expect(
      reverse.kind === "match" && reverse.opponent?.decklist,
    ).toBeUndefined();
    await staff.mutation(rounds.rewindLatestRound, args);
    expect(await viewer.query(readOpponent, link)).toBeNull();
    const roundId = await staff.mutation(rounds.startTournament, args);
    await staff.mutation(rounds.publishPairings, { roundId });
    expect(await viewer.query(readOpponent, link)).toBeNull();
    expect(await viewer.query(detail, { ...event, code: row.code })).toEqual(
      expected,
    );
    const next = await matchForPlayer(
      t,
      args.tournamentId,
      1,
      registrationIds[0],
    );
    const replacement = player(
      await opponentNumber(t, next._id, registrationIds[0], registrationIds),
    );
    const view = await replacement.query(current, args);
    if (view.kind !== "match") throw new Error("Missing replacement");
    expect(
      await replacement.query(readOpponent, { ...link, matchId: next._id }),
    ).toBeNull();
    expect(
      await replacement.query(readOpponent, view.opponent!.decklist!),
    ).toEqual(expected);
  },
);

test("a standings hold neither delays the directory nor extends match access", async () => {
  const { staff, viewer, event, args, t, release, link, match } = await pair({
    decklistPublication: "start",
    reviewStandings: true,
  });
  const lists = await t.query(directory, event);
  expect(lists).toHaveLength(1);
  expect(await link()).toBeUndefined();
  const seat = (await release())!;
  expect(await viewer.query(readOpponent, seat)).not.toBeNull();
  await playOutCurrentRound(t, args.tournamentId);
  const standings = () => playerStandings(viewer, args);
  expect(await standings()).toBeNull();
  expect(await viewer.query(readOpponent, seat)).toBeNull();
  expect(await t.query(directory, event)).toEqual(lists);
  const roundId = match.tournamentRoundId;
  const approval = await staff.query(rounds.previewStandings, { roundId });
  await staff.mutation(rounds.releaseStandings, {
    roundId,
    expectedToken: approval!.token,
  });
  expect((await standings())?.roundNumber).toBe(1);
  expect(await viewer.query(readOpponent, seat)).toBeNull();
  expect(await t.query(directory, event)).toEqual(lists);
});

test("eligible corrections update the match reader, stale forms fail and loss of eligibility retires the link", async () => {
  const { staff, args, registrationIds, viewer, release, link, player } =
    await pair({
      decklistPublication: "start",
      enforceDecklistLegality: false,
    });
  const initial = (await release())!;
  const correct = (expectedRevision: number, name: string, quantity = 60) =>
    staff.mutation(decklists.correctDecklist, {
      registrationId: registrationIds[0],
      reason: "Private correction",
      expectedRevision,
      ...boards(name, quantity),
      sideboard: [{ name: "Dain Ironfoot", quantity: 1 }],
    });
  await correct(1, "Forest");
  await expect(correct(1, "Island")).rejects.toThrow(/changed/);
  await expect(
    player(1).mutation(decklists.submitMyDecklist, {
      ...args,
      expectedRevision: 1,
      ...boards("Island"),
    }),
  ).rejects.toThrow(/closed/);
  expect(await viewer.query(readOpponent, initial)).toEqual({
    name: "Player 1",
    ...boards("Forest"),
    sideboard: [{ name: "Dáin Ironfoot", quantity: 1 }],
  });
  await correct(2, "Island", 1);
  expect(await link()).toBeUndefined();
  expect(await viewer.query(readOpponent, initial)).toBeNull();
  await correct(3, "Unresolved private text");
  expect(await link()).toBeUndefined();
  await correct(4, "Island");
  expect(await viewer.query(readOpponent, initial)).toBeNull();
  const fresh = (await link())!;
  expect(await viewer.query(readOpponent, fresh)).toMatchObject({
    maindeck: boards("Island").maindeck,
  });
});

test.each(["result", "cancel", "drop", "dq", "viewer DQ", "revoke"] as const)(
  "%s retires match access independently of the directory",
  async (action) => {
    const {
      t,
      staff,
      args,
      event,
      registrationIds,
      viewer,
      viewerId,
      release,
      link,
    } = await pair({ decklistPublication: "start" });
    const initial = (await release())!;
    expect(await viewer.query(readOpponent, initial)).not.toBeNull();
    if (action === "result")
      await viewer.mutation(api.tournaments.player.reportMyMatchResult, {
        matchId: initial.matchId,
        myGameWins: 2,
        opponentGameWins: 0,
      });
    else if (action === "cancel")
      await staff.mutation(lifecycle.cancelTournament, args);
    else if (action === "drop") await reviewAndDrop(viewer, args.tournamentId);
    else if (action === "revoke")
      await rawSeed(t, "Remove confirmation while a reader is open", (ctx) =>
        ctx.db.patch("tournamentRegistrations", viewerId, {
          entryStatus: "cancelled",
          participationStatus: undefined,
        }),
      );
    else
      await adjudicate(staff, {
        kind: "dq",
        registrationId: action === "dq" ? registrationIds[0] : viewerId,
        reason: "Private ruling",
      });
    expect(await viewer.query(readOpponent, initial)).toBeNull();
    if (action !== "revoke") expect(await link()).toBeUndefined();
    expect(await t.query(directory, event)).toHaveLength(
      action === "dq" ? 0 : 1,
    );
  },
);

test.each([undefined, "private"] as const)(
  "sharing at %s gives no match link",
  async (decklistPublication) => {
    const { release } = await pair({ decklistPublication });
    expect(await release()).toBeUndefined();
  },
);

test("byes and paper exceptions never supply an opponent deck", async () => {
  const { staff, args, registrationIds, player } = await field(
    { decklistPublication: "start" },
    3,
  );
  for (const registrationId of registrationIds)
    await staff.mutation(decklists.setDecklistException, {
      registrationId,
      expectedRevision: 0,
      exception: "paper",
    });
  const roundId = await staff.mutation(rounds.startTournament, args);
  await staff.mutation(rounds.publishPairings, { roundId });
  let byes = 0;
  for (const n of [1, 2, 3]) {
    const view = await player(n).query(current, args);
    if (view.kind !== "match") throw new Error("Missing pairing");
    if (view.me.isBye) byes++;
    expect(view.opponent?.decklist).toBeUndefined();
    expect(
      await player(n).query(readOpponent, {
        matchId: view.match._id,
        token: "guess",
      }),
    ).toBeNull();
  }
  expect(byes).toBe(1);
});

test("a known link rechecks release, active seats and the saved revision even without a result", async () => {
  const { t, viewer, viewerId, match, registrationIds, link, release } =
    await pair({ decklistPublication: "start" });
  const initial = (await release())!;
  const opponentId = registrationIds[0];
  const roundId = match.tournamentRoundId;
  const read = () => viewer.query(readOpponent, initial);
  await rawSeed(
    t,
    "Isolate release from replacement by withholding this same round",
    (ctx) =>
      ctx.db.patch("tournamentRounds", roundId, {
        pairingsPublishedAt: undefined,
      }),
  );
  expect(await read()).toBeNull();
  await rawSeed(
    t,
    "Keep the table unresolved while varying participation independently",
    async (ctx) => {
      await ctx.db.patch("tournamentRounds", roundId, {
        pairingsPublishedAt: Date.now(),
      });
      await ctx.db.patch("tournamentRegistrations", viewerId, {
        participationStatus: "eliminated",
      });
    },
  );
  expect(await link()).toBeUndefined();
  expect(await read()).toBeNull();
  await rawSeed(t, "Check the other seat independently", async (ctx) => {
    await ctx.db.patch("tournamentRegistrations", viewerId, {
      participationStatus: "active",
    });
    await ctx.db.patch("tournamentRegistrations", opponentId, {
      participationStatus: "dropped",
    });
  });
  expect(await link()).toBeUndefined();
  expect(await read()).toBeNull();
  await rawSeed(
    t,
    "Restore the pairing with an email-shaped name stamp",
    (ctx) =>
      ctx.db.patch("tournamentRegistrations", opponentId, {
        participationStatus: "active",
        playerName: "private@example.test",
      }),
  );
  expect(await read()).toEqual({ name: "Unnamed player", ...boards("Island") });
  await rawSeed(
    t,
    "Simulate a stale list pointer after a revision change",
    (ctx) =>
      ctx.db.patch("tournamentRegistrations", opponentId, {
        decklistRevision: 2,
      }),
  );
  expect(await read()).toBeNull();
});

test("only the eligible current Companion is shared, using the saved catalog spelling", async () => {
  const { t, staff, player, args, event, registrationIds } = await field({
    format: "modern",
    decklistPublication: "start",
    decklistAudience: "registered",
  });
  const name = "Keruga, the Macrosage";
  const companion = name.toUpperCase();
  const submitted = {
    ...boards("Island"),
    sideboard: [{ name: companion, quantity: 2 }],
    companion,
  };
  await player(1).mutation(decklists.submitMyDecklist, {
    ...args,
    ...submitted,
    expectedRevision: 0,
    rawText: `60 Island\nCompanion\n1 ${companion}\nSideboard\n2 ${companion}`,
  });
  await player(2).mutation(decklists.submitMyDecklist, {
    ...args,
    ...boards("Forest"),
    companion: "Private note",
    sideboard: [{ name: "Private note", quantity: 1 }],
    expectedRevision: 0,
  });
  const reader = player(3);
  expect(await reader.query(directory, event)).toBeNull();
  const roundId = await staff.mutation(rounds.startTournament, args);
  const rows = await reader.query(directory, event);
  expect(rows).toEqual([{ name: "Player 1", code: expect.any(String) }]);
  const link = { ...event, code: rows![0].code };
  expect(await t.query(detail, link)).toBeNull();
  const publicBoards = {
    name: "Player 1",
    ...boards("Island"),
    sideboard: [{ name, quantity: 2 }],
  };
  expect(await reader.query(detail, link)).toEqual({
    ...publicBoards,
    companion: name,
  });
  await staff.mutation(rounds.publishPairings, { roundId });
  async function pairedReader(index: number) {
    const id = registrationIds[index];
    const match = await matchForPlayer(t, args.tournamentId, 1, id);
    const viewer = player(
      await opponentNumber(t, match._id, id, registrationIds),
    );
    const view = await viewer.query(current, args);
    if (view.kind !== "match") throw new Error("Missing released match");
    return { viewer, grant: view.opponent?.decklist };
  }
  expect((await pairedReader(1)).grant).toBeUndefined();
  const { viewer, grant } = await pairedReader(0);
  if (!grant) throw new Error("Missing opponent link");
  const read = () => viewer.query(readOpponent, grant);
  expect(await read()).toEqual({ ...publicBoards, companion: name });
  const correction = {
    ...submitted,
    registrationId: registrationIds[0],
    reason: "private reason",
  };
  await staff.mutation(decklists.correctDecklist, {
    ...correction,
    companion: undefined,
    expectedRevision: 1,
  });
  expect(await reader.query(detail, link)).toEqual(publicBoards);
  expect(await read()).toEqual(publicBoards);
  expect(
    await staff.query(decklists.getDecklistForRegistration, {
      registrationId: registrationIds[0],
      now: Date.now(),
    }),
  ).toMatchObject({
    original: { companion, rawText: expect.stringContaining("Companion") },
    correctionReason: correction.reason,
  });
  await staff.mutation(decklists.correctDecklist, {
    ...correction,
    expectedRevision: 2,
    companion: "Island",
    sideboard: [{ name: "Island", quantity: 1 }],
  });
  expect(await read()).toBeNull();
  expect((await pairedReader(0)).grant).toBeUndefined();
  expect(await reader.query(detail, link)).toBeNull();
  expect(await reader.query(directory, event)).toEqual([]);
});

test("a reused Companion follows only destination corrections and loses both reader links when ineligible", async () => {
  const { t, staff, player, args, event, registrationIds } = await field(
    {
      format: "modern",
      decklistPublication: "start",
      decklistAudience: "registered",
    },
    4,
  );
  const { tournament } = await staff.query(lifecycle.getTournamentSetup, args);
  const tournamentId = await staff.mutation(lifecycle.createTournament, {
    organizationId: tournament.organizationId,
    name: "Private source",
    startDate: Date.now(),
    playerCapacity: 8,
    format: "modern",
    decklistRequired: true,
  });
  await staff.mutation(lifecycle.updateTournamentSetup, {
    tournamentId,
    decklistPublication: "private",
  });
  await staff.mutation(lifecycle.publishTournament, { tournamentId });
  const entrant = player(1);
  const sourceId = await entrant.mutation(
    api.tournaments.registrations.registerSelf,
    { tournamentId },
  );
  const first = "Gyruda, Doom of Depths";
  const second = "Keruga, the Macrosage";
  const cards = {
    ...boards("Island"),
    sideboard: [
      { name: first, quantity: 1 },
      { name: second, quantity: 2 },
    ],
  };
  await entrant.mutation(decklists.submitMyDecklist, {
    tournamentId,
    expectedRevision: 0,
    ...cards,
    companion: first,
    rawText: `Companion
1 ${first}
Deck
60 Island
Sideboard
1 ${first}
2 ${second}`,
  });
  await staff.mutation(decklists.correctDecklist, {
    registrationId: sourceId,
    expectedRevision: 1,
    ...cards,
    companion: second,
    reason: "Private source correction",
    deckName: "Private title",
  });
  const inspectSource = () =>
    staff.query(decklists.getDecklistForRegistration, {
      registrationId: sourceId,
      now: Date.now(),
    });
  const before = await inspectSource();
  const registrationId = registrationIds[0];
  const copy = await entrant.query(decklists.getMyPreviousDecklist, {
    destinationId: registrationId,
    sourceId,
    now: Date.now(),
  });
  expect(copy).toEqual({
    ...cards,
    companion: second,
    deckName: "Private title",
    corrected: true,
  });
  if (!copy) throw new Error("Missing source");
  const { maindeck, sideboard, companion, deckName } = copy;
  await entrant.mutation(decklists.submitMyDecklist, {
    ...args,
    expectedRevision: 0,
    expectedRegistrationId: registrationId,
    maindeck,
    sideboard,
    companion,
    deckName,
  });
  const roundId = await staff.mutation(rounds.startTournament, args);
  await staff.mutation(rounds.publishPairings, { roundId });
  const match = await matchForPlayer(t, args.tournamentId, 1, registrationId);
  const viewer = player(
    await opponentNumber(t, match._id, registrationId, registrationIds),
  );
  const view = await viewer.query(current, args);
  if (view.kind !== "match" || !view.opponent?.decklist)
    throw new Error("Missing opponent link");
  const grant = view.opponent.decklist;
  const [row] = (await viewer.query(directory, event))!;
  const read = () =>
    Promise.all([
      viewer.query(readOpponent, grant),
      viewer.query(detail, { ...event, code: row.code }),
    ]);
  const publicList = { name: "Player 1", ...cards, companion: second };
  expect(await read()).toEqual([publicList, publicList]);
  const correction = {
    registrationId,
    reason: "Private destination correction",
    ...cards,
  };
  await staff.mutation(decklists.correctDecklist, {
    ...correction,
    expectedRevision: 1,
    companion: first,
  });
  const corrected = { ...publicList, companion: first };
  expect(await read()).toEqual([corrected, corrected]);
  await staff.mutation(decklists.correctDecklist, {
    ...correction,
    expectedRevision: 2,
    sideboard: [{ name: "Island", quantity: 1 }],
    companion: "Island",
  });
  expect(await read()).toEqual([null, null]);
  expect(await viewer.query(directory, event)).toEqual([]);
  expect(await inspectSource()).toEqual(before);
});

test("both readers use saved recognition and verdict when Companion review changes after a delay", async () => {
  const { t, staff, viewer, registrationIds, event, release, link, args } =
    await pair({ format: "modern", decklistPublication: "start" });
  const matchLink = (await release())!;
  const [row] = (await viewer.query(directory, event))!;
  const direct = { ...event, code: row.code };
  const delay = (delayed: boolean) =>
    t.mutation(internal.cardCatalog.setDelayed, {
      version: fixtureRelease.version,
      delayed,
    });
  const correct = (expectedRevision: number, companion: string) =>
    staff.mutation(decklists.correctDecklist, {
      ...boards("Forest"),
      sideboard: [{ name: companion, quantity: 1 }],
      companion,
      expectedRevision,
      registrationId: registrationIds[0],
      reason: "Private review",
    });
  await delay(true);
  await correct(1, "ISLAND");
  const published = {
    name: "Player 1",
    ...boards("Forest"),
    sideboard: [{ name: "Island", quantity: 1 }],
    companion: "Island",
  };
  expect(await viewer.query(readOpponent, matchLink)).toEqual(published);
  await delay(false);
  expect(
    await staff.query(decklists.getDecklistForRegistration, {
      registrationId: registrationIds[0],
      now: Date.now(),
    }),
  ).toMatchObject({
    check: { status: "illegal" },
    decklist: { verdict: { status: "unverified" } },
  });
  expect(await viewer.query(detail, direct)).toEqual(published);
  expect(await viewer.query(readOpponent, matchLink)).toEqual(published);
  await correct(2, "Unknown private name");
  expect(await link()).toBeUndefined();
  expect(await viewer.query(readOpponent, matchLink)).toBeNull();
  expect(await viewer.query(detail, direct)).toBeNull();
  await correct(3, "Gyruda, Doom of Depths");
  const restored = (await link())!;
  expect(await viewer.query(readOpponent, matchLink)).toBeNull();
  expect(await viewer.query(readOpponent, restored)).toMatchObject({
    companion: "Gyruda, Doom of Depths",
  });
  await reviewAndDrop(viewer, args.tournamentId);
  expect(await viewer.query(readOpponent, restored)).toBeNull();
  expect(await viewer.query(directory, event)).toHaveLength(1);
});
