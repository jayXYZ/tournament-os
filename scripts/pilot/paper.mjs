import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { print } from "./browser.mjs";

const lines = (text) =>
  text
    .split(/\n/)
    .map((s) => s.trim())
    .filter(Boolean);
function name(n) {
  return (
    { 1: "Alpha", 2: "Bravo", 3: "StaffB", 17: "Late" }[n] ??
    "Guest" + String(n).padStart(2, "0")
  );
}
const label = (n) => name(n) + " #" + n;
export function checkSheet(
  text,
  format,
  draw,
  number,
  round = "Round 6 · Quarterfinals",
  bye = "Bye",
) {
  const pages = text
    .split("\f")
    .map(lines)
    .filter((page) => page.length);
  const [rows, ...rest] = pages;
  const header = format === "Result slips" ? 3 : 4;
  for (const page of rest) {
    assert.deepEqual(page.slice(0, header), rows.slice(0, header));
    rows.push(...page.slice(header));
  }
  assert(rows[1].endsWith(" · " + format));
  const byes = draw
    .filter((r) => r.players.length === 1)
    .map((r) => label(number(r.players[0])));
  const pairs = draw
    .filter((r) => r.players.length === 2)
    .map(({ match, players }) => [
      match.tableNumber,
      ...players.map((p) => label(number(p))),
    ]);
  if (format === "By table") {
    assert.deepEqual(
      rows.slice(header),
      pairs
        .map((row) => row.join(" "))
        .concat(byes.map((name) => bye + " " + name)),
    );
  } else if (format === "By last name") {
    const names = pairs.flatMap(([table, a, b]) => [
      a + " " + b + " " + table,
      b + " " + a + " " + table,
    ]);
    names.push(...byes.map((name) => name + " " + bye));
    assert.deepEqual(rows.slice(header), names.sort());
  } else {
    assert.deepEqual(
      rows.slice(header),
      pairs.flatMap(([table, a, b]) => [
        "Table " + table + " " + round + " · Best of 3",
        a + " Game wins",
        b + " Game wins",
        "Games drawn Judge needed",
      ]),
    );
  }
}

export async function finalSheets(visible, manager, ranks) {
  await visible.getByRole("tab", { name: "Standings" }).click();
  const buttons = visible.getByRole("listitem").getByRole("button");
  await expect(buttons).toHaveCount(16);
  const expected = [];
  for (const [n, rank, w, l, d, pts, ...rates] of ranks) {
    const percentages = rates.map((rate) => (100 * rate).toFixed(1) + "%");
    const record = [w, l, d].join("–");
    const row = buttons.nth(rank - 1);
    await row.click();
    const values = lines(await row.innerText());
    // Chromium includes the screen-reader rank prefix in innerText.
    assert.deepEqual(values.slice(0, 3), ["Rank", String(rank), name(n)]);
    assert.deepEqual(values.slice(-3), [
      record,
      String(pts),
      "OMW " +
        percentages[0] +
        " · GW " +
        percentages[1] +
        " · OGW " +
        percentages[2],
    ]);
    expected.push([rank, label(n), record, pts, ...percentages].join(" "));
  }
  for (const size of ["Letter", "A4"]) {
    const sheet = await print(manager, "Standings", size);
    assert.deepEqual(lines(sheet).slice(4), expected);
  }
  console.log(expected.join("\n"));
}
