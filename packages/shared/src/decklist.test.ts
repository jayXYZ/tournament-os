import { expect, test } from "vitest";
import {
  MAX_RAW_TEXT_LENGTH,
  boardCardCount,
  normalizeBoard,
  parseDecklist,
  type Boards,
} from "./decklist";
import { checkDecklist, flaggedStatus, reviewFlag } from "./decklist-legality";
import { fixtureCatalog as catalog } from "./decklist.fixture";
import {
  constructedFormats,
  isCatalogDelayed,
  reviewAfter,
} from "./decklist-coverage";
const card = (name: string, quantity = 1) => ({ name, quantity });
test.each(["\n", "\r", "\r\n"])(
  "paste uses the structured limits and normalization with %j",
  (newline) => {
    const parsed = parseDecklist(
      [
        " Deck ",
        " 4 Example Card (SET) 123",
        "2x Another Card",
        "1 example CARD",
        "",
        "Sideboard:",
        "2 Side Card",
      ].join(newline),
    );
    expect(parsed.errors).toEqual([]);
    expect(boardCardCount(parsed.maindeck)).toBe(7);
    expect(boardCardCount(parsed.sideboard)).toBe(2);
    expect(parsed.maindeck).toEqual(
      normalizeBoard("Maindeck", [
        card(" Example Card ", 4),
        card("Another Card", 2),
        card("example CARD"),
      ]).entries,
    );
  },
);
test("keeps punctuation and board boundaries, including after an unknown header", () => {
  const name = "Fire // Ice";
  expect(
    parseDecklist(
      "1 Fire // Ice\nSideboard\nCommander\n2X Fire // Ice\nMaindeck\n1 Urza's Saga\nMainboard\n 1 x Urza's Saga",
    ),
  ).toEqual({
    maindeck: [card(name), card("Urza's Saga", 2)],
    sideboard: [card(name, 2)],
    errors: [{ line: 3, message: expect.any(String) }],
  });
});
test("reports malformed, ambiguous and oversized lines instead of dropping input", () => {
  const lines = [
    "0 Island",
    "-2 Island",
    "4x",
    "1 *F*",
    "1.2 Island",
    "x Island",
    "1 Plains (ABC)",
    "1 Forest (A) 1",
    "1 A [SET] 1",
    "2 Forest (ABC) 1 (DEF) 2",
    "1 " + "a".repeat(201),
    "5001 Forest",
    "2 4x Island",
    "1 x2 Island",
    "2 100 Forest",
    "1 2 (FDN) 4",
    "1 4.5 Swamp",
  ];
  expect(parseDecklist(lines.join("\n")).errors.map((e) => e.line)).toEqual(
    lines.map((_, i) => i + 1),
  );
  expect(parseDecklist("1 Island\n".repeat(501)).errors[0].line).toBe(501);
  expect(
    parseDecklist(" ".repeat(MAX_RAW_TEXT_LENGTH + 1)).errors,
  ).toHaveLength(1);
});
const at = catalog.updatedAt;
const policy = { format: "standard" as const, enforceDecklistLegality: true };
function check(
  maindeck = [card("Island", 60)],
  sideboard: typeof maindeck = [],
  now = at,
) {
  return checkDecklist({ maindeck, sideboard }, policy, 1, now, catalog);
}
test("December 12 release pins the Standard eligibility, ban and exception fixtures", () => {
  const standardRows = [...catalog.cards.values()].filter((row) => !row[3]);
  const snapshot = {
    unlimited: standardRows
      .filter((row) => row[1][0] === "L" && row[2] === 0)
      .map((row) => row[0])
      .sort(),
    banned: standardRows
      .filter((row) => row[1][0] === "B")
      .map((row) => row[0])
      .sort(),
  };
  for (const name of snapshot.unlimited)
    expect(check([card(name, 60)]).status).toBe("legal");
  expect(snapshot.unlimited).toEqual([
    "Cid, Timeless Artificer",
    "Forest",
    "Hare Apparent",
    "Island",
    "Mountain",
    "Plains",
    "Slime Against Humanity",
    "Sphinx's Approach",
    "Swamp",
    "Tempest Hawk",
    "Wastes",
  ]);
  expect(snapshot.banned).toEqual([
    "Abuelo's Awakening",
    "Badgermole Cub",
    "Cori-Steel Cutter",
    "Gran-Gran",
    "Heartfire Hero",
    "Hopeless Nightmare",
    "Monstrous Rage",
    "Proft's Eidetic Memory",
    "Screaming Nemesis",
    "Stormchaser's Talent",
    "This Town Ain't Big Enough",
    "Up the Beanstalk",
    "Vivi Ornitier",
  ]);
  for (const name of snapshot.banned)
    expect(check(undefined, [card(name)]).issues).toEqual([
      { rule: "banned", main: 0, side: 1, card: name },
    ]);
  for (const name of [
    "Ragnarok, Divine Deliverance",
    "Black Lotus",
    "Ajani, Nacatl Pariah",
    "Agadeem's Awakening",
    "Delver of Secrets",
    "Delver of Secrets // Insectile Aberration",
    "Lightning Bolt",
  ])
    expect(check(undefined, [card(name)]).issues[0].rule).toBe("ineligible");
  expect(check(undefined, [card("Leyline of Resonance")]).status).toBe("legal");
});
test.each([
  [59, 15, "illegal"],
  [60, 14, "legal"],
  [60, 15, "legal"],
  [61, 15, "legal"],
  [60, 16, "illegal"],
] as const)("size %i + %i", (main, side, status) => {
  expect(check([card("Island", main)], [card("Island", side)]).status).toBe(
    status,
  );
});
test.each([
  ["Spectacular Spider-Man", "Ademi of the Silkchutes"],
  ["Treasure Map", "treasure map//treasure cove"],
  ["Treasure Map", "Treasure Map /// Treasure Cove"],
  ["Llanowar Elves", "LLANOWAR ELVES"],
  ["Dáin Ironfoot", "Dain Ironfoot"],
  ["Mjölnir, Hammer of Thor", "Mjolnir, Hammer of Thor"],
])("combines %s and %s", (name, alias) => {
  const main = [card("Plains", 56), card(name, 4)];
  expect(check(main).status).toBe("legal");
  expect(check(main, [card(alias)]).issues).toMatchObject([
    { rule: "copies", main: 4, side: 1 },
  ]);
});
test("catalog freshness only needs the timestamp and feed status", () => {
  const info = { updatedAt: at };
  expect(isCatalogDelayed(info, at - 1)).toBe(true);
  expect(isCatalogDelayed(info, at)).toBe(false);
  expect(isCatalogDelayed(info, at + reviewAfter - 1)).toBe(false);
  expect(isCatalogDelayed(info, at + reviewAfter)).toBe(true);
  expect(isCatalogDelayed({ ...info, delayed: true }, at)).toBe(true);
});

test("weekly updates allow for publication lag before card violations go to review", () => {
  const day = 24 * 60 * 60 * 1000;
  const banned = [card("Badgermole Cub")];
  expect(check(undefined, banned, at + 8 * day).status).toBe("illegal");
  expect(check(undefined, banned, at + 9 * day).status).toBe("unverified");
});

test("unknown names and feed mismatches require review, valid lists never expire", () => {
  const boards = { maindeck: [card("Island", 60)], sideboard: [] };
  expect(check(undefined, [card("Definitely not a name")]).status).toBe(
    "unverified",
  );
  expect(
    checkDecklist(boards, { ...policy, dataVersion: "other" }, 1, at, catalog)
      .status,
  ).toBe("unverified");
  expect(checkDecklist(boards, policy, 1, at, null).status).toBe("unverified");
  expect(check(undefined, [], at + reviewAfter * 100).status).toBe("legal");
  expect(
    check(undefined, [card("Badgermole Cub")], at + reviewAfter).status,
  ).toBe("unverified");
  expect(check([card("Island", 59)], [], at + reviewAfter).status).toBe(
    "illegal",
  );
});

test.each([
  ["modern", "Lightning Bolt", 1, "legal"],
  ["pioneer", "Lightning Bolt", 1, "illegal"],
  ["pioneer", "Seven Dwarves", 7, "legal"],
  ["modern", "Seven Dwarves", 8, "illegal"],
  ["legacy", "Black Lotus", 1, "illegal"],
  ["legacy", "Brainstorm", 4, "legal"],
  ["premodern", "Brainstorm", 1, "illegal"],
  ["premodern", "Erhnam Djinn", 4, "legal"],
  ["vintage", "Black Lotus", 1, "legal"],
  ["vintage", "Black Lotus", 2, "illegal"],
  ["vintage", "Snow-Covered Island", 60, "legal"],
  ["modern", "Nazgûl", 9, "legal"],
  ["modern", "Nazgûl", 10, "illegal"],
] as const)("%s checks %s × %i", (format, name, count, status) => {
  const boards = {
    maindeck: [
      card("Island", 60),
      ...(count > 1 ? [card(name, count - 1)] : []),
    ],
    sideboard: [card(name)],
  };
  expect(
    checkDecklist(boards, { ...policy, format }, 1, at, catalog).status,
  ).toBe(status);
});
test.each(["draft", "sealed"] as const)(
  "%s checks minimum, leaves the pool for review",
  (format) => {
    const pool = (size: number) =>
      checkDecklist(
        { maindeck: [card("Foo", size)], sideboard: [card("Bar", 60)] },
        { ...policy, format },
        1,
        at,
        null,
      );
    expect(pool(39).status).toBe("illegal");
    expect(pool(40)).toMatchObject({
      status: "unverified",
      issues: [{ rule: "pool" }],
    });
  },
);

test("numeric English card names survive quantity validation", () => {
  expect(parseDecklist("1 1996 World Champion (PCEL) 1\n1 +2 Mace")).toEqual({
    maindeck: [card("1996 World Champion"), card("+2 Mace")],
    sideboard: [],
    errors: [],
  });
});
test("a proven violation takes precedence without hiding unknown cards", () => {
  const mixed = check(undefined, [card("Badgermole Cub"), card("Unresolved")]);
  expect(mixed.status).toBe("illegal");
  expect(mixed.issues.map((issue) => issue.rule)).toEqual([
    "banned",
    "unknown",
  ]);
  expect(check([card("Unresolved")]).status).toBe("illegal");
});

test("accepts List collector numbers, suffixes and finish markers", () => {
  expect(
    parseDecklist(
      "1 Island (PLST) DOM-123\n2 Island (ABC) 1a★ *F*\n1 Island *E*",
    ),
  ).toEqual({ maindeck: [card("Island", 4)], sideboard: [], errors: [] });
  expect(parseDecklist("1 Island (PLST) DOM-").errors).toHaveLength(1);
});

test("printing details preserve X and parenthesized names", () => {
  expect(
    parseDecklist(
      "1 X *F*\n1 X (UST) 151\n1 x X\n1 B.F.M. (Big Furry Monster) (UGL) 28",
    ),
  ).toEqual({
    maindeck: [card("X", 3), card("B.F.M. (Big Furry Monster)")],
    sideboard: [],
    errors: [],
  });
});

test("all indexed names survive printing metadata and finish markers", () => {
  const names = [...catalog.cards.values()].map((row) => row[0]);
  const changed = names.filter(
    (name) => parseDecklist(`1 ${name} (ABC) 1 *F*`).maindeck[0]?.name !== name,
  );
  expect(changed).toEqual([]);
});

test.each([
  "Fear (split card) /// Loathing",
  "Erase (Not the Urza’s Legacy One)",
])("preserves and checks the punctuation variant %s", (name) => {
  const preview = parseDecklist("1 " + name);
  expect(preview.errors).toEqual([]);
  expect(preview.maindeck).toEqual([card(name)]);
  expect(check(undefined, preview.maindeck).issues[0].rule).toBe("ineligible");
});

const keruga = "Keruga, the Macrosage";
const modern = { ...policy, format: "modern" as const };
test("Companion headings mark one included sideboard copy, even with printing details or an alias", () => {
  const parsed = parseDecklist(
    `Companion:\n1 ${keruga} (IKO) 225\nDeck\n60 Island\nSideboard\n14 Forest`,
    catalog.cards,
  );
  expect(parsed).toMatchObject({
    errors: [],
    companion: keruga,
    sideboard: [card("Forest", 14), card(keruga)],
  });
  const review = checkDecklist(parsed, modern, 1, at, catalog);
  expect(review).toMatchObject({
    status: "unverified",
    issues: [{ rule: "companion", main: 60, side: 15, card: keruga }],
  });
  expect(
    checkDecklist({ ...parsed, companion: undefined }, modern, 1, at, catalog)
      .status,
  ).toBe("legal");
  const repeated = parseDecklist(
    `60 Island\nSideboard\n2 ${keruga}\ncompanion\n1 ${keruga.toUpperCase()}`,
    catalog.cards,
  );
  expect(repeated.sideboard).toEqual([card(keruga, 2)]);
  expect(repeated.companion).toBe(keruga);
  expect(
    parseDecklist(
      "Companion\n1 Dain Ironfoot\nSideboard\n1 Dáin Ironfoot",
      catalog.cards,
    ),
  ).toMatchObject({
    companion: "Dáin Ironfoot",
    sideboard: [card("Dáin Ironfoot")],
  });
});

test.each([
  "Companion",
  "Companion\nDeck\n60 Island",
  "Companion\n2 Island",
  "Companion\n1 Island\n1 Island",
  "Companion\n1 Island\nCompanion\n1 Forest",
  "Sideboard\n5000 Island\nCompanion\n1 Forest",
])("invalid declaration is a line error: %s", (text) => {
  expect(parseDecklist(text).errors.length).toBeGreaterThan(0);
});

test.each([
  ["59 Island", "", keruga, "minimum"],
  ["60 Island", "15 Forest", keruga, "sideboard"],
  [`60 Island\n4 ${keruga}`, "", keruga, "copies"],
  ["60 Island", "", "Island", "notCompanion"],
  ["60 Island", "5 Lightning Bolt", "Mystery", "copies"],
] as const)(
  "a declaration does not mask %s / %s / %s",
  (main, side, name, rule) => {
    const parsed = parseDecklist(
      `${main}\nSideboard\n${side}\nCompanion\n1 ${name}`,
      catalog.cards,
    );
    expect(parsed.errors).toEqual([]);
    const check = checkDecklist(parsed, modern, 1, at, catalog);
    expect(check.status).toBe("illegal");
    expect(check.issues.map((item) => item.rule)).toContain(rule);
  },
);
test("both plausible and conflicting starting decks stay unverified and Limited keeps pool review", () => {
  // Lightning Bolt violates Keruga's restriction, which needs manual review.
  const parsed = parseDecklist(
    `60 Island\n1 Lightning Bolt\nCompanion\n1 ${keruga}`,
  );
  for (const data of [catalog, null])
    expect(checkDecklist(parsed, modern, 1, at, data)).toMatchObject({
      status: "unverified",
      issues: expect.arrayContaining([
        expect.objectContaining({ rule: "companion" }),
      ]),
    });
  const limited = checkDecklist(
    { ...parsed, sideboard: [card(keruga, 20)] },
    { ...policy, format: "sealed" },
    1,
    at,
    catalog,
  );
  expect(limited).toMatchObject({
    status: "unverified",
    issues: [{ rule: "companion" }, { rule: "pool" }],
  });
  expect(checkDecklist(parsed, policy, 1, at, catalog).status).toBe("illegal");
  expect(
    checkDecklist(parsed, policy, 1, at + reviewAfter, catalog).status,
  ).toBe("unverified");
});

test("a stored flag reproduces the live status whether or not the catalog is current", () => {
  const island = { name: "Island", quantity: 60 };
  const side = (name: string, quantity = 1) => [{ name, quantity }];
  const lists: Boards[] = [
    { maindeck: [island], sideboard: [] },
    { maindeck: [{ ...island, quantity: 40 }], sideboard: [] },
    { maindeck: [{ ...island, quantity: 39 }], sideboard: side("Forest") },
    { maindeck: [island], sideboard: side("Forest", 16) },
    { maindeck: [island], sideboard: side("Badgermole Cub") },
    { maindeck: [island], sideboard: side("Badgermole Cub", 16) },
    { maindeck: [island], sideboard: side("Black Lotus", 2) },
    { maindeck: [island], sideboard: side("Unknown name") },
    {
      maindeck: [island],
      sideboard: side("Keruga, the Macrosage"),
      companion: "Keruga, the Macrosage",
    },
    { maindeck: [island], sideboard: side("Forest"), companion: "Forest" },
    { maindeck: [island], sideboard: side("Island"), companion: "Island" },
    {
      maindeck: [island],
      sideboard: side("Unknown name"),
      companion: "Unknown name",
    },
  ];
  const seen = new Set<string>();
  for (const format of [...constructedFormats, "draft", "sealed"] as const)
    for (const boards of lists)
      for (const data of [catalog, null]) {
        const policy = { format, enforceDecklistLegality: true };
        const flag = reviewFlag(boards, policy, data);
        seen.add(flag ?? "legal");
        for (const [now, delayed] of [
          [catalog.updatedAt, false],
          [catalog.updatedAt, true],
          [catalog.updatedAt + reviewAfter, false],
        ] as const) {
          const live = data && { ...data, delayed };
          expect(
            flag
              ? flaggedStatus(flag, !!live && isCatalogDelayed(live, now))
              : "legal",
          ).toBe(checkDecklist(boards, policy, 1, now, live).status);
        }
      }
  expect([...seen].sort()).toEqual(["cards", "legal", "size", "unverified"]);
});
