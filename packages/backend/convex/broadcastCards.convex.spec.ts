import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import { type CardImageRow, imageBuckets } from "./model/cardImages";
import {
  organizerIdentity,
  playerIdentity,
  rawSeed,
  seedTournamentWithPlayers,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

// The card and deck overlays (model/broadcastCards.ts), driven through the
// public functions.

const { cards, desk, outputs, setup } = api.broadcasts;
const { decklists, lifecycle, rounds, testing } = api.tournaments;

const NOW = 1_800_000_000_000;
const DAY = 24 * 60 * 60 * 1000;
const url = (id: string, face = "front", size = "display", type = "webp") =>
  `https://cards.scryfall.io/${size}/${face}/${id[0]}/${id[1]}/${id}.${type}`;

const CATALOG: CardImageRow[] = [
  [
    "Delver of Secrets // Insectile Aberration",
    "Creature — Human",
    1,
    "de1",
    1,
  ],
  ["Fire // Ice", "Instant", 4, "f1e", 0],
  ["Island", "Basic Land — Island", 0, "151", 0],
  ["Lurrus of the Dream-Den", "Legendary Creature — Cat", 3, "1u4", 0],
  ["Ornithopter", "Artifact Creature — Thopter", 0, "0a1", 0],
  ["Seat of the Synod", "Artifact Land", 0, "5ea", 0],
  ["Spell Pierce", "Instant", 1, "5b1", 0],
];

type SeedOptions = Partial<Parameters<typeof seedTournamentWithPlayers>[1]>;

async function stream(options: SeedOptions = {}) {
  const t = createConvexTest();
  const { tournamentId, registrationIds: ids } =
    await seedTournamentWithPlayers(t, {
      name: "Regional",
      playerCount: 2,
      ...options,
    });
  const owner = t.withIdentity(organizerIdentity);
  const event = { tournamentId };
  const { organizationId } = (
    await owner.query(lifecycle.getTournamentSetup, event)
  ).tournament;
  await t.mutation(internal.cardImages.publish, {
    updatedAt: 1,
    start: 0,
    parts: imageBuckets(CATALOG),
  });
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    decklistRequired: true,
    enforceDecklistLegality: false,
  });
  const broadcastId = await owner.mutation(setup.create, {
    organizationId,
    name: "Main stream",
  });
  await owner.mutation(setup.follow, {
    broadcastId,
    ...event,
    expectedTournamentId: null,
  });
  const { outputs: sources } = (await owner.query(setup.get, {
    broadcastId,
  }))!;
  const source = (label: string) => sources.find((row) => row.label === label)!;
  const card = { ...event, outputId: source("Card").outputId };
  return {
    t,
    owner,
    event,
    ids,
    organizationId,
    broadcastId,
    deckOnAir: async (side: "left" | "right") =>
      (await t.query(outputs.deck, {
        code: source(`Table A ${side} deck`).code,
      }))!,
    cardOnAir: async () =>
      (await t.query(outputs.card, { code: source("Card").code }))!.card,
    source,
    onDesk: () => owner.query(cards.list, { broadcastId }),
    decksOnDesk: () => owner.query(cards.decks, { broadcastId }),
    show: (
      name: string,
      printingId: string | null = null,
      face: "front" | "back" = "front",
      replaces: string | null = null,
    ) =>
      owner.mutation(cards.set, {
        ...card,
        card: { name, printingId, face },
        replaces,
      }),
    clear: (replaces: string) =>
      owner.mutation(cards.set, { ...card, card: null, replaces }),
    printings: (name: string) =>
      owner.action(cards.printings, { broadcastId, name }),
    submit: (
      maindeck: [number, string][],
      sideboard: [number, string][] = [],
      rest: { companion?: string; deckName?: string } = {},
    ) => {
      const board = (rows: [number, string][]) =>
        rows.map(([quantity, name]) => ({ name, quantity }));
      return t
        .withIdentity(playerIdentity(1))
        .mutation(decklists.submitMyDecklist, {
          ...event,
          expectedRevision: 0,
          maindeck: board(maindeck),
          sideboard: board(sideboard),
          ...rest,
        });
    },
    assign: async () => {
      await owner.mutation(rounds.startTournament, event);
      const [match] = (await owner.query(desk.matchChoices, event))!.matches;
      const { tables } = await owner.query(desk.get, { broadcastId });
      const { featureTableId, assignmentRevision } = tables[0];
      await owner.mutation(desk.assign, {
        featureTableId,
        assignmentRevision,
        matchId: match.matchId,
        leftRegistrationId: ids[0],
      });
      return { featureTableId, assignmentRevision: assignmentRevision + 1 };
    },
  };
}

const searchCard = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  name: "Fire // Ice",
  games: ["paper"],
  image_status: "highres_scan",
  image_uris: { png: `${url(id, "front", "png", "png")}?1` },
  set_name: "Apocalypse",
  collector_number: "128",
  released_at: "2001-06-04",
  ...overrides,
});

const scryfall = vi.fn<(address: string, init: RequestInit) => Response>();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  scryfall.mockReset();
  vi.stubGlobal("fetch", scryfall);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("a deck shows its companion apart, and its cards by type and then mana value", async () => {
  const { assign, deckOnAir, decksOnDesk, submit, t } = await stream();
  expect(await deckOnAir("left")).toEqual({
    palette: "dark",
    event: "Regional",
    commentators: [],
    deck: null,
  });
  await submit(
    [
      [50, "Island"],
      [4, "Seat of the Synod"],
      [4, "Fire // Ice"],
      [4, "Homemade Card"],
      [4, "Spell Pierce"],
      [4, "Delver of Secrets"],
      [4, "Ornithopter"],
    ],
    [
      [2, "Spell Pierce"],
      [1, "Lurrus of the Dream-Den"],
    ],
    { companion: "Lurrus of the Dream-Den", deckName: "Izzet Tempo" },
  );
  await rawSeed(
    t,
    "the legality catalog, which completes a front face's name, is not published here",
    async (ctx) => {
      const list = (await ctx.db.query("tournamentDecklists").first())!;
      await ctx.db.patch("tournamentDecklists", list._id, {
        maindeck: list.maindeck.map((row) =>
          row.name === "Delver of Secrets"
            ? {
                ...row,
                catalogName: "Delver of Secrets // Insectile Aberration",
              }
            : row,
        ),
      });
    },
  );
  const { featureTableId } = await assign();
  expect((await deckOnAir("left")).deck).toEqual({
    player: "Player 1",
    name: "Izzet Tempo",
    companion: {
      name: "Lurrus of the Dream-Den",
      count: 1,
      image: url("1u4"),
    },
    main: [
      { name: "Ornithopter", count: 4, image: url("0a1") },
      {
        name: "Delver of Secrets // Insectile Aberration",
        count: 4,
        image: url("de1"),
      },
      { name: "Spell Pierce", count: 4, image: url("5b1") },
      { name: "Fire // Ice", count: 4, image: url("f1e") },
      { name: "Homemade Card", count: 4, image: null },
      { name: "Seat of the Synod", count: 4, image: url("5ea") },
      { name: "Island", count: 50, image: url("151") },
    ],
    side: [{ name: "Spell Pierce", count: 2, image: url("5b1") }],
  });
  // The other player never submitted a list.
  expect((await deckOnAir("right")).deck).toBeNull();
  expect(await decksOnDesk()).toEqual([
    {
      featureTableId,
      side: "left",
      hasList: true,
      withoutPicture: ["Homemade Card"],
    },
    { featureTableId, side: "right", hasList: false, withoutPicture: [] },
  ]);
});

test("a deck follows its side of the table and the names typed over it", async () => {
  const { assign, deckOnAir, ids, owner, submit } = await stream();
  await submit([[60, "Island"]]);
  const table = await assign();
  await owner.mutation(desk.setPlayerDisplay, {
    ...table,
    registrationId: ids[0],
    changes: { name: "Ada", deck: "Mono Blue" },
  });
  await owner.mutation(desk.setLeftPlayer, {
    ...table,
    registrationId: ids[1],
  });
  expect((await deckOnAir("left")).deck).toBeNull();
  expect((await deckOnAir("right")).deck).toMatchObject({
    player: "Ada",
    name: "Mono Blue",
  });
});

test("the rest of a draft pool stays off a deck, and a later draft hides it", async () => {
  const swiss = (phaseOrder: number) => ({
    phaseOrder,
    phaseType: "swiss" as const,
    phaseRoundMode: "fixed" as const,
    phaseTotalRounds: 1,
  });
  const { assign, deckOnAir, decksOnDesk, event, submit, t } = await stream();
  await submit([[60, "Island"]], [[15, "Spell Pierce"]]);
  await assign();
  expect((await deckOnAir("left")).deck!.side).toHaveLength(1);
  await rawSeed(t, "a started event keeps its format", async (ctx) => {
    await ctx.db.patch("tournaments", event.tournamentId, { format: "draft" });
  });
  expect((await deckOnAir("left")).deck!.side).toEqual([]);
  await rawSeed(t, "a second draft needs a full pod", async (ctx) => {
    const phases = await ctx.db.query("tournamentPhases").take(5);
    const [phase] = phases;
    await ctx.db.patch("tournamentPhases", phase._id, {
      ...swiss(2),
      draftStatus: "building",
    });
  });
  expect((await deckOnAir("left")).deck).toBeNull();
  expect(await decksOnDesk()).toEqual([]);
});

test("the desk shows, turns over and clears a card", async () => {
  const { cardOnAir, clear, onDesk, show } = await stream();
  expect(await cardOnAir()).toBeNull();
  const name = "Delver of Secrets // Insectile Aberration";
  await show("delver of secrets // insectile aberration");
  expect(await cardOnAir()).toEqual({
    name,
    image: url("de1", "front", "png", "png"),
  });
  await show(name, "de1", "back");
  expect(await cardOnAir()).toEqual({
    name,
    image: url("de1", "back", "png", "png"),
  });
  expect(await onDesk()).toMatchObject([
    {
      label: "Card",
      card: {
        name,
        printingId: "de1",
        face: "back",
        twoSided: true,
        image: url("de1", "back"),
      },
    },
  ]);
  // Fire // Ice is one picture, whatever is asked for.
  await show("Fire // Ice", null, "back");
  expect((await cardOnAir())!.image).toBe(url("f1e", "front", "png", "png"));
  await clear("f1e");
  expect(await cardOnAir()).toBeNull();
});

test("a card needs a known name and printing, and leaves with the event", async () => {
  const { broadcastId, cardOnAir, event, owner, show } = await stream();
  await expect(show("Homemade Card")).rejects.toThrow("no picture");
  // Never an address someone else chose.
  await expect(show("Island", "../evil")).rejects.toThrow("again");
  await show("Island");
  await owner.mutation(setup.follow, {
    broadcastId,
    tournamentId: null,
    expectedTournamentId: event.tournamentId,
  });
  expect(await cardOnAir()).toBeNull();
  await expect(show("Island")).rejects.toThrow("event just changed");
});

test("a late press never undoes another producer's card", async () => {
  const { cardOnAir, clear, show } = await stream();
  const delver = CATALOG[0][0];
  await show(delver);
  await show("Island");
  const changed = "The card changed";
  await expect(show(delver, "de1", "back", "de1")).rejects.toThrow(changed);
  await expect(clear("de1")).rejects.toThrow(changed);
  expect((await cardOnAir())!.name).toBe("Island");
  await clear("151");
  await expect(show(delver, "de1", "back", "de1")).rejects.toThrow(changed);
  expect(await cardOnAir()).toBeNull();
});

test("two spellings of one card are one card", async () => {
  const { assign, deckOnAir, submit, t } = await stream();
  await submit(
    [
      [57, "Island"],
      [1, "Fire"],
      [2, "Fire // Ice"],
    ],
    [
      [2, "Lurrus"],
      [1, "Lurrus of the Dream-Den"],
    ],
    { companion: "Lurrus of the Dream-Den" },
  );
  await rawSeed(
    t,
    "the legality catalog, which joins the spellings, is not published here",
    async (ctx) => {
      const list = (await ctx.db.query("tournamentDecklists").first())!;
      const joined = (rows: typeof list.maindeck) =>
        rows.map((row) =>
          row.name === "Fire"
            ? { ...row, catalogName: "Fire // Ice" }
            : row.name === "Lurrus"
              ? { ...row, catalogName: "Lurrus of the Dream-Den" }
              : row,
        );
      await ctx.db.patch("tournamentDecklists", list._id, {
        maindeck: joined(list.maindeck),
        sideboard: joined(list.sideboard),
      });
    },
  );
  await assign();
  expect((await deckOnAir("left")).deck).toMatchObject({
    companion: { name: "Lurrus of the Dream-Den", count: 1 },
    main: [
      { name: "Fire // Ice", count: 3 },
      { name: "Island", count: 57 },
    ],
    side: [{ name: "Lurrus of the Dream-Den", count: 2 }],
  });
});

test("a card on the overlay turns over after its printing leaves the catalog", async () => {
  const { cardOnAir, show, t } = await stream();
  const name = CATALOG[0][0];
  await show(name);
  await t.mutation(internal.cardImages.publish, {
    updatedAt: 2,
    start: 0,
    parts: imageBuckets([]),
  });
  await show(name, "de1", "back");
  expect((await cardOnAir())!.image).toBe(url("de1", "back", "png", "png"));
  await t.mutation(internal.cardImages.publish, {
    updatedAt: 3,
    start: 0,
    parts: imageBuckets([[name, "Creature", 1, "new", 1]]),
  });
  await show(name);
  expect((await cardOnAir())!.image).toBe(url("new", "front", "png", "png"));
  await expect(show(name, "de1")).rejects.toThrow("again");
});

test("deck and card links show nothing to a wrong code and never an email", async () => {
  const { assign, deckOnAir, ids, organizationId, source, submit, t } =
    await stream();
  await submit([[60, "Island"]]);
  await assign();
  await rawSeed(t, "names are checked when they are entered", async (ctx) => {
    const seats = await ctx.db.query("tournamentMatchPlayers").take(5);
    const seat = seats.find(({ playerId }) => playerId === ids[0])!;
    await ctx.db.patch("tournamentMatchPlayers", seat._id, {
      playerName: "ada@example.com",
    });
  });
  expect((await deckOnAir("left")).deck!.player).toBeNull();
  const [card, deck] = [source("Card").code, source("Table A left deck").code];
  for (const code of [card, "", "NOPE"])
    expect(await t.query(outputs.deck, { code })).toBeNull();
  for (const code of [deck, "", "NOPE"])
    expect(await t.query(outputs.card, { code })).toBeNull();
  await rawSeed(t, "archiving has no public function", async (ctx) => {
    await ctx.db.patch("organizations", organizationId, { status: "archived" });
  });
  expect(await t.query(outputs.deck, { code: deck })).toBeNull();
  expect(await t.query(outputs.card, { code: card })).toBeNull();
});

test("deleting the event takes its card off the overlay", async () => {
  const { broadcastId, cardOnAir, event, onDesk, organizationId, owner, t } =
    await stream();
  const tournamentId = await owner.mutation(testing.createTestTournament, {
    organizationId,
    name: "Practice",
    startDate: Date.now(),
    dummyPlayerCount: 4,
  });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  await owner.mutation(setup.follow, {
    broadcastId,
    tournamentId,
    expectedTournamentId: event.tournamentId,
  });
  await owner.mutation(cards.set, {
    outputId: (await onDesk())[0].outputId,
    tournamentId,
    card: { name: "Island", printingId: null, face: "front" },
    replaces: null,
  });
  expect(await cardOnAir()).not.toBeNull();
  await owner.mutation(lifecycle.deleteTournament, { tournamentId });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await cardOnAir()).toBeNull();
});

test("a card needs no event and stays up when one is chosen", async () => {
  const { broadcastId, cardOnAir, event, onDesk, owner } = await stream();
  const follow = (from: typeof event | null, to: typeof event | null) =>
    owner.mutation(setup.follow, {
      broadcastId,
      tournamentId: to?.tournamentId ?? null,
      expectedTournamentId: from?.tournamentId ?? null,
    });
  const show = async (on: typeof event | null, name: string) =>
    owner.mutation(cards.set, {
      outputId: (await onDesk())[0].outputId,
      tournamentId: on?.tournamentId ?? null,
      card: { name, printingId: null, face: "front" },
      replaces: null,
    });
  await show(event, "Island");
  await expect(show(null, "Ornithopter")).rejects.toThrow("event just changed");
  // A card chosen for an event leaves with it.
  await follow(event, null);
  expect(await cardOnAir()).toBeNull();
  await expect(show(event, "Island")).rejects.toThrow("event just changed");
  await show(null, "Ornithopter");
  await follow(null, event);
  expect(await cardOnAir()).toMatchObject({ name: "Ornithopter" });
});

test("printings are looked up once a week and survive Scryfall being away", async () => {
  const { cardOnAir, printings, show } = await stream();
  scryfall.mockImplementation(() =>
    Response.json({
      data: [
        searchCard("aa1", { set_name: "Newer", released_at: "2024-01-02" }),
        searchCard("bb1"),
        searchCard("cc1", { image_status: "missing" }),
        searchCard("dd1", { oversized: true }),
        searchCard("ee1", { name: "Fire" }),
      ],
    }),
  );
  const found = [
    { printingId: "aa1", label: "Newer #128 (2024)", twoSided: false },
    { printingId: "bb1", label: "Apocalypse #128 (2001)", twoSided: false },
  ];
  expect(await printings("fire // ice")).toEqual(found);
  const [address, init] = scryfall.mock.calls[0];
  expect(new URL(address).searchParams.get("q")).toBe(
    '!"Fire // Ice" game:paper',
  );
  expect(init.headers).toMatchObject({
    "User-Agent": expect.stringContaining("PaperPairings"),
  });
  expect(await printings("Fire // Ice")).toEqual(found);
  expect(scryfall).toHaveBeenCalledTimes(1);
  await show("Fire // Ice", "aa1");
  expect((await cardOnAir())!.image).toBe(url("aa1", "front", "png", "png"));

  vi.setSystemTime(NOW + 8 * DAY);
  scryfall.mockImplementation(() => new Response(null, { status: 429 }));
  expect(await printings("Fire // Ice")).toEqual(found);
  expect(scryfall).toHaveBeenCalledTimes(2);
});

test("lookups are spaced out for everyone, and a failed one says so", async () => {
  const { printings } = await stream();
  scryfall.mockImplementation(() => new Response(null, { status: 503 }));
  const failed = "No other printings were found";
  const timeout = vi.spyOn(AbortSignal, "timeout");
  await expect(printings("Island")).rejects.toThrow(failed);
  // The desk calls itself offline after five seconds without an answer.
  expect(timeout.mock.calls[0][0]).toBeLessThan(4000);
  // The second within a second never reaches Scryfall.
  await expect(printings("Ornithopter")).rejects.toThrow(failed);
  expect(scryfall).toHaveBeenCalledTimes(1);
  vi.setSystemTime(NOW + 2000);
  scryfall.mockImplementation(() => Response.json({ data: [] }));
  // An empty answer is not saved for a week.
  await expect(printings("Ornithopter")).rejects.toThrow(failed);
  vi.setSystemTime(NOW + 4000);
  scryfall.mockImplementation(() =>
    Response.json({ data: [searchCard("aa1", { name: "Ornithopter" })] }),
  );
  expect(await printings("Ornithopter")).toHaveLength(1);
  await expect(printings("Homemade Card")).rejects.toThrow("no picture");
  expect(scryfall).toHaveBeenCalledTimes(3);
});
