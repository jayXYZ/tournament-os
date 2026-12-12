// Offline release tool. Review the rules, bans and exceptions before updating
// the pins. The application never downloads card data at submission time.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createGunzip } from "node:zlib";
import { Readable } from "node:stream";
import { createInterface } from "node:readline";
import assert from "node:assert/strict";
import { format } from "prettier";

const source =
  "https://data.scryfall.io/default-cards/default-cards-20261212100624.jsonl.gz";
const sha256 =
  "e9c26ea23f31c2a8dc7e14cc980a97d8a7326b4dd85ac36bcd1c133b1fcca87c";
const archive = readFileSync(process.argv[2]);
assert.equal(createHash("sha256").update(archive).digest("hex"), sha256);
const cards = new Map();
const ineligible = new Set();
const ineligibleAliases = new Map();
for await (const line of createInterface({
  input: Readable.from([archive]).pipe(createGunzip()),
})) {
  const card = JSON.parse(line);
  const {
    name,
    oracle_id: id,
    legalities: { standard },
    layout,
  } = card;
  // Reversible promos have separate identities on their two faces.
  if (!id) {
    assert.equal(layout, "reversible_card");
    continue;
  }
  const front = card.card_faces?.[0];
  const printNames = [
    front?.name,
    ...(card.lang === "en"
      ? [
          card.flavor_name,
          card.printed_name,
          front?.flavor_name,
          front?.printed_name,
        ]
      : []),
  ].filter((alias) => alias && alias !== name);
  const meldResult =
    layout === "meld" &&
    card.all_parts.some(
      (p) => p.component === "meld_result" && p.name === name,
    );
  if (standard === "not_legal" || meldResult) {
    if (
      card.games.includes("paper") &&
      ![
        "token",
        "double_faced_token",
        "art_series",
        "emblem",
        "minigame",
      ].includes(layout)
    ) {
      ineligible.add(name);
      for (const alias of printNames) {
        const previous = ineligibleAliases.get(alias);
        ineligibleAliases.set(
          alias,
          previous === undefined || previous === name ? name : null,
        );
      }
    }
    continue;
  }
  assert(["banned", "legal"].includes(standard));
  const text = [
    card.oracle_text,
    ...(card.card_faces ?? []).map((face) => face.oracle_text),
  ].join("\n");
  if (/deck can have/i.test(text))
    assert(
      text.includes("A deck can have any number of cards named " + name + "."),
    );
  const unlimited =
    /^Basic Land\b/.test(card.type_line) ||
    text.includes("A deck can have any number");
  const entry = cards.get(id) ?? {
    name,
    standard,
    unlimited,
    aliases: new Set(),
    paper: false,
  };
  assert.equal(entry.name, name);
  assert.equal(entry.standard, standard);
  entry.paper ||= card.games.includes("paper");
  for (const alias of printNames) entry.aliases.add(alias);
  cards.set(id, entry);
}
const legal = [],
  banned = [],
  unlimited = [],
  aliases = [];
for (const card of cards.values()) {
  assert(card.paper);
  (card.standard === "banned"
    ? banned
    : card.unlimited
      ? unlimited
      : legal
  ).push(card.name);
  for (const alias of card.aliases) aliases.push([alias, card.name]);
}
// Leave ambiguous short names unresolved. A known Standard identity always
// takes precedence over an ineligible printing or game piece.
for (const [alias, canonical] of ineligibleAliases) {
  if (canonical !== null) ineligible.add(alias);
}
for (const name of [
  ...legal,
  ...banned,
  ...unlimited,
  ...aliases.map(([name]) => name),
])
  ineligible.delete(name);
// Pin exact accent-free aliases only when unique across the catalog. Do
// not strip arbitrary characters from unknown input during a rules check.
const withoutAccents = (name) => name.normalize("NFD").replace(/\p{M}/gu, "");
const spellings = new Map();
for (const name of [
  ...legal,
  ...unlimited,
  ...banned,
  ...aliases.map(([a]) => a),
  ...ineligible,
  ...ineligibleAliases.keys(),
]) {
  const ascii = withoutAccents(name).toLowerCase();
  const existing = spellings.get(ascii);
  spellings.set(
    ascii,
    existing === undefined || existing === name ? name : null,
  );
}
for (const card of cards.values()) {
  for (const name of [card.name, ...card.aliases]) {
    const ascii = withoutAccents(name);
    if (ascii !== name && spellings.get(ascii.toLowerCase()) === name)
      aliases.push([ascii, card.name]);
  }
}
assert.equal(cards.size, 5472);
assert.equal(banned.length, 13);
assert.equal(unlimited.length, 11);
// Keep generated diffs grouped by initial. No art, prices, rules text or
// player data. Only names needed for local eligibility and copy checks.
function groups(names) {
  const result = {};
  for (const name of [...names].sort()) {
    assert(!name.includes("|"));
    const key = name[0].toLowerCase();
    result[key] = result[key] ? result[key] + "|" + name : name;
  }
  return Object.values(result);
}
const manifest = {
  source,
  sha256,
  version: "standard-20261212100624-v1",
  retrieved: "2026-12-12",
  rulesEffective: "2026-11-30",
  // Align inward to the minute buckets shared by the web and native clocks.
  availableFrom: "2026-12-12T10:07:00.000Z",
  expires: "2026-12-19T10:06:00.000Z",
  parserExceptions: [
    ...new Set(
      [
        ...legal,
        ...ineligible,
        ...banned,
        ...unlimited,
        ...aliases.map(([name]) => name),
      ].filter(
        (name) =>
          /[()[\]]/.test(name) ||
          /^(?:x\d*|[+-]?\d+(?:\.\d+)?x?)(?:\s|$)/i.test(name),
      ),
    ),
  ].sort(),
  banned: banned.sort(),
  unlimited: unlimited.sort(),
};
for (const boundary of [manifest.availableFrom, manifest.expires])
  assert.equal(Date.parse(boundary) % 60_000, 0);
const data = {
  version: manifest.version,
  aliases: aliases.sort(),
  legal: groups(legal),
  ineligible: groups(ineligible),
};
writeFileSync(
  "packages/shared/src/standard-manifest.json",
  await format(JSON.stringify(manifest), { parser: "json" }),
);
writeFileSync(
  "packages/shared/src/standard-snapshot.json",
  await format(JSON.stringify(data), { parser: "json" }),
);
