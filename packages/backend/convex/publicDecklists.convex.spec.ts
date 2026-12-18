import { expect, test } from "vitest";
import { fixtureRelease } from "../../shared/src/decklist.fixture";
import { api } from "./_generated/api";
import {
  organizerIdentity,
  playerIdentity,
  playOutCurrentRound,
  rawSeed,
  seedTournamentWithPlayers,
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
    decklistAudience?: "registered" | "event";
    format?: "sealed" | "modern";
    enforceDecklistLegality?: boolean;
  } = {},
) {
  const t = createConvexTest(true);
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Decklist Cup",
    playerCount: 8,
    autoPublishPairings: false,
    phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 1 }],
  });
  await rawSeed(
    t,
    "Use the fixed paper catalog without fetching live data",
    async (ctx) => {
      await ctx.db.insert("cardReleases", {
        version: fixtureRelease.version,
        source: "fixture",
        counts: [],
        updatedAt: Date.now(),
      });
      for (const [number, contents] of fixtureRelease.parts.entries()) {
        await ctx.db.insert("cardBuckets", { number, contents });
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
      await ctx.db.patch(registrationIds[0], {
        participationStatus: "dropped",
      });
      await ctx.db.patch(registrationIds[1], {
        participationStatus: "eliminated",
      });
      await ctx.db.patch(registrationIds[2], {
        participationStatus: "disqualified",
      });
      await ctx.db.patch(registrationIds[3], {
        playerName: "hidden@example.test",
      });
      const catalog = await ctx.db.query("cardReleases").unique();
      await ctx.db.delete(catalog!._id);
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
        ctx.db.patch(registrationIds[1], {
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
      async (ctx) => (await ctx.db.get(registrationIds[0]))!.decklistCode!,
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
  await staff.mutation(rounds.startTournament, args);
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
  await staff.mutation(decklists.correctDecklist, {
    ...correction,
    expectedRevision: 2,
    companion: "Island",
    sideboard: [{ name: "Island", quantity: 1 }],
  });
  expect(await reader.query(detail, link)).toBeNull();
  expect(await reader.query(directory, event)).toEqual([]);
});
