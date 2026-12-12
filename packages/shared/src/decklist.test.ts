import { expect, test } from "vitest";
import {
  MAX_RAW_TEXT_LENGTH,
  boardCardCount,
  normalizeBoard,
  parseDecklist,
} from "./decklist";
import {
  checkDecklist,
  standardExpiry,
  standardVersion,
} from "./decklist-legality";
import snapshot from "./standard-manifest.json";
import index from "./standard-snapshot.json";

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
const at = Date.parse("2026-12-13T00:00Z");
const policy = { format: "standard" as const, enforceDecklistLegality: true };
function check(
  maindeck = [card("Island", 60)],
  sideboard: typeof maindeck = [],
  now = at,
) {
  return checkDecklist({ maindeck, sideboard }, policy, 1, now);
}
test("December 12 release pins the Standard eligibility, ban and exception fixtures", () => {
  expect(standardVersion).toBe("standard-20261212100624-v1");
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
test("unknown names, missing coverage, future and expired snapshots cannot pass", () => {
  expect(check(undefined, [card("Definitely not a name")]).status).toBe(
    "unverified",
  );
  expect(
    checkDecklist(
      { maindeck: [card("Island", 60)], sideboard: [] },
      { ...policy, format: "modern" },
      1,
      at,
    ).issues[0].rule,
  ).toBe("unsupported");
  expect(
    checkDecklist(
      { maindeck: [card("Island", 60)], sideboard: [] },
      { ...policy, dataVersion: "new release" },
      1,
      at,
    ).status,
  ).toBe("unverified");
  expect(check(undefined, [], 0).issues[0].rule).toBe("unavailable");
  expect(check(undefined, [], standardExpiry - 1).status).toBe("legal");
  expect(check(undefined, [], standardExpiry).issues[0].rule).toBe("expired");
});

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
  const names = [
    ...[...index.ineligible, ...index.legal].flatMap((group) =>
      group.split("|"),
    ),
    ...index.aliases.map(([alias]) => alias),
    ...snapshot.banned,
    ...snapshot.unlimited,
  ];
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
