import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";
import { print } from "./browser.mjs";

export const button = (root, name) =>
  root.getByRole("button", { name, exact: true });
export const eventName = "Local Qualifier";
export const names = ['Zoë, "Ace"', "=River", "Lou", "Sky"];
const header =
  "event,phase,round,scope,rank,player,match_wins,match_losses,match_draws,match_points,omw_pct,gw_pct,ogw_pct";
export const privateFields =
  /00072|field\.invalid|publisher|eligib|shared|answer/i;

// Only the seating is random. A beats C 2–1, B beats D 2–0 with three
// drawn games, then B beats A 2–0. Each drawn game earns one game point.
// C must stay third by Swiss order even though D now has higher OMW.
// Columns after the name are wins, losses, OMW, GW and OGW (33% floor).
export function expected([a, c], [b, d]) {
  assert.deepEqual([a, b, c, d].sort(), names.toSorted());
  const swiss = [
    [a, 1, 0, 33, 200 / 3, 100 / 3],
    [b, 1, 0, 33, 60, 33],
    [c, 0, 1, 100, 100 / 3, 200 / 3],
    [d, 0, 1, 100, 33, 60],
  ];
  const final = [
    [b, 2, 0, (33 + 50) / 2, 500 / 7, (33 + 40) / 2],
    [a, 1, 1, (33 + 100) / 2, 40, (100 / 3 + 500 / 7) / 2],
    [c, 0, 1, 50, 100 / 3, 40],
    [d, 0, 1, 100, 33, 500 / 7],
  ];
  return { swiss, final };
}
const label = (name) => name + " #" + (names.indexOf(name) + 1);
export async function paper(page, round, rows) {
  const expectedRows = rows.map(([name, w, l, ...rates], i) =>
    [
      i + 1,
      label(name),
      [w, l, 0].join("–"),
      3 * w,
      ...rates.map((n) => n.toFixed(1) + "%"),
    ].join(" "),
  );
  for (const size of ["Letter", "A4"]) {
    const text = await print(page, "Standings", size);
    assert.doesNotMatch(text, privateFields);
    const lines = text
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    assert.equal(lines[0], eventName);
    assert(
      lines[1].startsWith("Phase " + round + " · ") &&
        lines[1].includes("Round " + round + " · "),
    );
    assert.deepEqual(lines.slice(4), expectedRows);
  }
}
export async function picker(page) {
  await button(page, "Export CSV").click();
  return page.getByRole("dialog", { name: "Export standings" });
}
export async function held(page, round) {
  const dialog = await picker(page);
  for (const label of [
    "Through round " + round,
    "Phase " + round + " standings",
  ]) {
    await expect(
      dialog.getByRole("option", { name: label + " — Standings not released" }),
    ).toHaveJSProperty("disabled", true);
  }
  await expect(
    dialog.getByRole("option", { name: /Final standings —/ }),
  ).toHaveJSProperty("disabled", true);
  await expect(button(dialog, "Download CSV")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
}
export async function release(page, final = false) {
  await button(page, "Review standings").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("listitem")).toHaveCount(4);
  await button(
    dialog,
    final ? "Release final standings" : "Release standings",
  ).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("No changes to release.")).toBeVisible();
}
export async function preview(page, round, scope) {
  const dialog = await picker(page);
  const select = dialog.locator("select");
  const label =
    scope === "phase"
      ? "Phase " + round + " standings"
      : scope === "round"
        ? "Through round " + round
        : "Final standings";
  await select.selectOption({ label });
  await expect(dialog.getByRole("status")).toHaveText(
    [eventName, "Phase " + round, "Round " + round, scope, "4 players"].join(
      " · ",
    ),
  );
  return dialog;
}
export async function download(page, round, scope, rows) {
  const dialog = await preview(page, round, scope);
  const waiting = page.waitForEvent("download");
  await button(dialog, "Download CSV").click();
  const file = await waiting;
  assert.equal(
    file.suggestedFilename(),
    `local-qualifier-phase-${round}-round-${round}-${scope}.csv`,
  );
  const data = readFileSync(await file.path(), "utf8");
  assert.doesNotMatch(data, privateFields);
  assert(data.startsWith(header + "\r\n"));
  const parsed = JSON.parse(
    execFileSync(
      "python3",
      [
        "-c",
        `import csv, json, sys
json.dump(list(csv.reader(sys.stdin, strict=True)), sys.stdout)`,
      ],
      { input: data },
    ),
  );
  assert.deepEqual(parsed, [
    header.split(","),
    ...rows.map(([name, w, l, ...rates], i) =>
      [
        eventName,
        "Phase " + round,
        round,
        scope,
        i + 1,
        (name === "=River" ? "'" : "") + label(name),
        w,
        l,
        0,
        w * 3,
        ...rates.map((n) => n.toFixed(4)),
      ].map(String),
    ),
  ]);
  await expect(dialog).toBeHidden();
  console.log("Verified round", round, scope, "CSV", rows.length, "ranks");
  return data;
}
export async function published(region, rows) {
  if (!rows) {
    await expect(region.getByText("No standings yet")).toBeVisible();
    await expect(region.getByRole("listitem")).toHaveCount(0);
    return;
  }
  const buttons = region.getByRole("listitem").getByRole("button");
  await expect(buttons).toHaveCount(rows.length);
  for (const [i, [name, w, l, ...rates]] of rows.entries()) {
    const row = buttons.nth(i);
    await expect(row).toContainText(name);
    if ((await row.getAttribute("aria-expanded")) !== "true") await row.click();
    const lines = (await row.innerText())
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    assert.deepEqual(lines.slice(0, 3), ["Rank", String(i + 1), name]);
    assert.deepEqual(lines.slice(-3), [
      [w, l, 0].join("–"),
      String(w * 3),
      rates
        .map((n, j) => ["OMW", "GW", "OGW"][j] + " " + n.toFixed(1) + "%")
        .join(" · "),
    ]);
  }
  assert.doesNotMatch(await region.innerText(), privateFields);
}
