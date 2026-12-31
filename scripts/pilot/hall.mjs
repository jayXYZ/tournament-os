import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { api } from "../../packages/backend/convex/_generated/api.js";
import { local } from "./local.mjs";
import { prepare, table } from "./event.mjs";
import { browse, print } from "./browser.mjs";
import { checkSheet } from "./paper.mjs";

const { rounds, registrations, publicResults } = api.tournaments;
const button = (p, name) => p.getByRole("button", { name, exact: true });
const at = (rows, name) =>
  rows.find((r) => r.players.some((p) => p.playerName === name));
const privateLabel = /fixed.?table|accessible|accommodation|table request/i;

async function manage(page, name, action) {
  await button(page, "Manage " + name).click();
  await page.getByRole("menuitem", { name: action, exact: true }).click();
}

async function request(
  page,
  name,
  n,
  { edit = false, clearOnly = false, refusal, search = name } = {},
) {
  const field = page.getByPlaceholder("Search name or #tag");
  await field.fill(search);
  await manage(
    page,
    name,
    clearOnly
      ? "Clear fixed table"
      : edit
        ? "Edit fixed table"
        : "Set fixed table",
  );
  const dialog = page.getByRole("dialog");
  if (n === null) await button(dialog, "Clear request").click();
  else {
    await dialog.getByLabel("Table number").fill(String(n));
    await button(dialog, "Save fixed table").click();
  }
  if (refusal) {
    await expect(dialog.getByRole("alert")).toContainText(refusal);
    await button(dialog, "Cancel").click();
  }
  await expect(dialog).toBeHidden();
  await field.clear();
}

async function change(page, rows, from, to, refusal) {
  await button(page, "Change table").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Current table").fill(String(from));
  await dialog.getByLabel("Destination table").fill(String(to));
  for (const n of [from, to]) {
    for (const p of table(rows, n)?.players ?? [])
      await expect(dialog).toContainText(p.playerName);
  }
  const save = button(dialog, table(rows, to) ? "Swap tables" : "Move match");
  if (refusal === "locked") await expect(save).toBeDisabled();
  else await save.click();
  if (refusal) {
    await expect(dialog.getByRole("alert")).toContainText(
      refusal === "locked" ? "has a result or award" : refusal,
    );
    await button(dialog, "Cancel").click();
  }
  await expect(dialog).toBeHidden();
}

async function advance(page, action, start) {
  await button(page, action).click();
  const dialog = page.getByRole("alertdialog");
  if (start) await expect(dialog).toContainText("Starting table " + start);
  await button(dialog, action).click();
}

async function starting(page, n) {
  await page.getByLabel("Starting table", { exact: true }).fill(String(n));
  await button(page, "Save starting table").click();
  await expect(
    page.getByText("New rounds will start at table " + n + "."),
  ).toBeVisible();
}

await local(async (env) => {
  const fixture = await prepare(env);
  await browse(env, (open) => hall(open, fixture, env.actor));
});
async function hall(open, f, actor) {
  const {
    first,
    owner,
    admin,
    event,
    publicCode,
    ids,
    book,
    seats,
    score,
    publish,
    complete,
    rewind,
    next,
    drop,
    rosterPage,
    spectator,
  } = f;
  const base = "/admin/tournaments/" + publicCode;
  const ops = await open("Owner", base + "/pairings");
  const roster = await open("Admin", base + "/registrations");
  const settings = await open("StaffA", base + "/settings");
  const play = "/tournaments/" + publicCode;
  const alpha = await open("Alpha", play + "/play", true);
  const bravo = await open("Bravo", play + "/play");
  const audience = await open(null, play);
  const visible = audience.getByRole("region", {
    name: "Pairings and standings",
  });
  const tag = (i) => "#" + ids[i - 1].slice(0, 8);

  const views = [
    ["Alpha", alpha, actor("Alpha")],
    ["Bravo", bravo, actor("Bravo")],
  ];
  const current = () => owner.query(rounds.getCurrentRound, event);
  async function pending(id, n, rows) {
    for (const row of rows.filter((r) => r.players.length === 1)) {
      assert.equal(row.match.tableNumber, undefined);
      // A tableless match cannot be the occupant of any source table.
      // Pair its ID with a real number and expect the occupant check to fail.
      await assert.rejects(
        owner.mutation(rounds.changeTable, {
          roundId: id,
          matchId: row.match._id,
          from: 140,
          to: 150,
          expectedRevision: (await current()).pairingRevision ?? 0,
          expectedOccupant: null,
        }),
        /Pairings changed/,
      );
    }
    const result = await spectator.query(publicResults.getPublicMatches, {
      publicCode,
      roundId: id,
    });
    assert.equal(result.round?.roundNumber, n - 1);
    const previous = await seats(result.round.roundId);
    assert.deepEqual(
      result.matches.map((m) => [
        m.matchId,
        m.tableNumber,
        ...m.players.map((p) => p.name),
      ]),
      previous.map((r) => [
        r.match._id,
        r.match.tableNumber ?? null,
        ...r.players.map((p) => p.playerName),
      ]),
    );
    assert.doesNotMatch(JSON.stringify(result), privateLabel);
    await expect(
      visible.getByText(
        n === 2 ? "1 of 1 round" : n - 1 + " of " + (n - 1) + " rounds",
      ),
    ).toBeVisible();
    assert.doesNotMatch(
      await audience.locator("body").innerText(),
      privateLabel,
    );
    for (const [name, page, client] of views) {
      const row = at(rows, name);
      if (!row) continue;
      const card = page.getByLabel("Current match");
      await expect(card).toContainText("Round " + n + " pairings pending");
      const text = await card.innerText();
      assert.doesNotMatch(text, /Table \d|vs |have a bye/i);
      for (const p of row.players)
        if (p.playerName !== name) assert(!text.includes(p.playerName));
      const live = await page.evaluate(() => window.live);
      const payload = await client.query(
        api.tournaments.player.getMyCurrentMatch,
        event,
      );
      assert.doesNotMatch(
        JSON.stringify(payload),
        /tableNumber|fixedTable|opponent/i,
      );
      assert.equal(live.kind, "pairings_pending");
      assert.equal(live.match, undefined);
      assert.equal(live.opponent, undefined);
      assert.doesNotMatch(await page.locator("body").innerText(), privateLabel);
    }
  }

  async function released(n, rows) {
    await expect(visible.getByText(n + " of " + n + " rounds")).toBeVisible();
    for (const { match, players } of rows) {
      const item = visible
        .getByRole("listitem")
        .filter({ hasText: players[0].playerName });
      if (players.length === 1) await expect(item).toContainText("Bye");
      else {
        await expect(item).toContainText(players[1].playerName);
        assert.equal(
          (await item.innerText()).trim().split(/\s/)[0],
          String(match.tableNumber),
        );
      }
    }
    assert.doesNotMatch(
      await audience.locator("body").innerText(),
      privateLabel,
    );
    for (const [name, page, client] of views) {
      const row = at(rows, name);
      if (!row) continue;
      const other = row.players.find((p) => p.playerName !== name);
      const seat = other ? "Table " + row.match.tableNumber : "You have a bye";
      const title = page
        .getByLabel("Current match")
        .locator("[data-slot=card-title]");
      await expect(title).toHaveText(
        seat + (other ? "vs " + other.playerName : ""),
      );
      const live = await page.evaluate(() => window.live);
      const payload = await client.query(
        api.tournaments.player.getMyCurrentMatch,
        event,
      );
      assert.doesNotMatch(JSON.stringify(payload), privateLabel);
      assert.equal(live.match._id, row.match._id);
      assert.equal(live.match.tableNumber, row.match.tableNumber ?? null);
      assert.equal(live.opponent?.name, other?.playerName);
      assert.doesNotMatch(await page.locator("body").innerText(), privateLabel);
    }
  }
  async function lockedAfterRelease(id, rows) {
    const round = await current();
    assert.equal(round._id, id);
    await expect(button(ops, "Change table")).toHaveCount(0);
    await assert.rejects(
      owner.mutation(rounds.changeTable, {
        roundId: id,
        from: 125,
        to: 126,
        matchId: table(rows, 125).match._id,
        expectedRevision: round.pairingRevision,
        expectedOccupant: null,
      }),
      /after they are published/,
    );
    assert.deepEqual(await seats(id), rows);
  }

  async function finish(id) {
    for (const r of await seats(id))
      if (!r.match.currentResultRevisionId) await score(r);
    await complete(id);
  }

  // Round one was drawn at 1 by the combined fixture. Settings only
  // change future draws. Confirm both kinds of conflict on held edits.
  await starting(settings, 101);
  await request(roster, "Alpha", 140);
  await request(roster, "Bravo", 140, {
    refusal: "same table for different matches",
  });
  await request(roster, "Bravo", 141, { search: tag(2) });
  await request(roster, "Guest10", 142, { refusal: "are opponents" });
  await request(roster, "Guest10", 140);
  await request(roster, "Guest10", null, { edit: true });
  const held = await seats(first);
  assert.equal(at(held, "Alpha").match.tableNumber, 140);
  assert.equal(at(held, "Bravo").match.tableNumber, 141);
  await change(ops, held, 140, 150, "is fixed");
  await drop();
  const awarded = at(held, "Guest15");
  const entered = held.find((r) => r.match.tableNumber < 100 && r !== awarded);
  await score(entered);
  const locked = await seats(first);
  assert.equal(at(locked, "Guest15").match.currentResultKind, "concession");
  for (const r of [entered, awarded]) {
    await change(ops, locked, r.match.tableNumber, 150, "locked");
    await request(
      roster,
      r.players.find((p) => p.playerName !== "Guest15").playerName,
      150,
      { refusal: "recorded result cannot move" },
    );
  }
  assert.deepEqual(await seats(first), locked);
  await publish(first);
  // Alpha and Guest09 will play different matches. Bravo will have
  // a bye and can share a request with Guest09 without blocking the retry.
  await request(roster, "Guest09", 140);
  assert.deepEqual(await seats(first), locked);
  await score(at(held, "Bravo"), 0, 2);
  await finish(first);
  console.log("held conflicts, locks and future request");
  await advance(ops, "Generate pairings", 101);
  const error = ops
    .getByRole("alert")
    .filter({ hasText: "same table for different matches" });
  await expect(error).toContainText(tag(1));
  await expect(error).toContainText(tag(9));
  await ops.getByRole("link", { name: "Registrations", exact: true }).click();
  await expect(error).toContainText(tag(1));
  await expect(error).toContainText(tag(9));
  await request(ops, "Guest09", 141, { edit: true, search: tag(9) });
  await expect(error).toBeHidden();
  await expect(ops.getByText(/Fixed table requests changed for/)).toContainText(
    tag(9),
  );
  await advance(ops, "Generate pairings", 101);
  await expect(button(ops, "Publish pairings")).toBeVisible();
  await ops.goto(base + "/pairings");
  const second = (await current())._id;
  const draw = await seats(second);

  assert.deepEqual(
    draw.map((r) => r.match.tableNumber),
    [undefined, 101, 102, 103, 104, 105, 140, 141],
  );
  assert.equal(at(draw, "Bravo").players[0].isBye, true);
  assert.equal(at(draw, "Guest09").match.tableNumber, 141);
  await request(roster, "Guest09", null, { edit: true });
  await request(roster, "Bravo", null, { edit: true });
  assert.deepEqual(await seats(second), draw);

  async function sheets(rows, round, held, bye) {
    for (const size of ["Letter", "A4"]) {
      for (const format of ["By table", "By last name", "Result slips"]) {
        const pdf = await print(ops, format, size, held);
        assert.doesNotMatch(pdf, privateLabel);
        assert(pdf.includes(" · " + round + " · " + format));
        checkSheet(pdf, format, rows, book.number, round, bye);
      }
    }
    console.log(
      round,
      held ? "held" : "released",
      "6 PDFs",
      rows.map((r) => [r.match.tableNumber ?? bye, ...book.pair(r.players)]),
    );
  }

  async function repair(row, expected) {
    const [a, b] = row.players.map((p) => p.playerName);
    await manage(ops, "table " + row.match.tableNumber, "Break pairing");
    await button(
      ops.getByRole("listitem").filter({ hasText: a }),
      "Pair player",
    ).click();
    const dialog = ops.getByRole("dialog");
    await expect(dialog.getByRole("combobox")).toContainText(b);
    await button(dialog, "Pair players").click();
    await expect(dialog).toBeHidden();
    const repaired = table(await seats(second), expected);
    assert.notEqual(repaired.match._id, row.match._id);
    assert.deepEqual(book.pair(repaired.players), book.pair(row.players));
  }

  await pending(second, 2, draw);
  await sheets(draw, "Round 2", true, "Bye");
  await repair(table(draw, 140), 140);
  await repair(table(draw, 105), 108);
  const preview = await open("Admin", base + "/pairings");
  await button(preview, "Print").click();
  await expect(preview.getByText(/Pairings are held/)).toBeVisible();
  const scorer = await open("StaffA", base + "/pairings");
  await manage(scorer, "table 101", "Enter result");
  const draft = scorer.getByRole("dialog", { name: "Enter match result" });
  await draft.getByRole("spinbutton").nth(0).fill("2");
  await draft.getByRole("spinbutton").nth(1).fill("1");
  await expect(button(draft, "Save result")).toBeEnabled();
  await change(ops, draw, 101, 125);
  await expect(draft.getByRole("alert")).toContainText("This match moved");
  await expect(button(draft, "Save result")).toBeDisabled();
  await scorer.close();
  await expect(preview.getByRole("dialog").getByRole("alert")).toContainText(
    "Reopen the preview",
  );
  await preview.keyboard.press("Escape");
  await button(preview, "Publish pairings").click();
  await expect(preview.getByRole("alertdialog")).toBeVisible();
  await change(ops, draw, 102, 103);
  await expect(preview.getByRole("alertdialog")).toBeHidden();
  await preview.close();
  const final = await seats(second);
  for (const [from, to] of [
    [101, 125],
    [102, 103],
    [103, 102],
  ]) {
    assert.equal(table(draw, from).match._id, table(final, to).match._id);
    assert.deepEqual(table(draw, from).players, table(final, to).players);
  }
  await pending(second, 2, final);
  await sheets(final, "Round 2", true, "Bye");
  // Count changes to the actual player live region, including any replay
  // after the existing connection drops. This cannot test spoken output.
  const status = alpha.locator("[role=status][aria-atomic=true].sr-only");
  await status.evaluate((node) => {
    window.observedStatus = node;
    window.notices = [];
    new MutationObserver(() => {
      if (node.textContent) window.notices.push(node.textContent);
    }).observe(node, { childList: true, subtree: true, characterData: true });
  });
  await advance(ops, "Publish pairings");
  await released(2, final);
  await lockedAfterRelease(second, final);
  await sheets(final, "Round 2", false, "Bye");
  await expect(status).toHaveText("", { timeout: 8000 });
  await alpha.context().setOffline(true);
  await alpha.evaluate(() => window.disconnect());
  await alpha.waitForFunction(() => !window.connected());
  await alpha.context().setOffline(false);
  await alpha.waitForFunction(() => window.connected());
  await released(2, final);
  await finish(second);
  const completed = await seats(second);
  const discarded = await next();
  const original = await seats(discarded);
  await pending(discarded, 3, original);
  assert(await status.evaluate((node) => node === window.observedStatus));
  assert.deepEqual(await alpha.evaluate(() => window.notices), [
    "Round 2 · Table 140",
  ]);
  assert(table(original, 101));
  assert.equal(at(original, "Alpha").match.tableNumber, 140);
  await starting(settings, 201);
  assert.deepEqual(await seats(discarded), original);
  await rewind();
  await lockedAfterRelease(second, completed);
  await complete(second);
  for (let n = 3; n <= 5; n++) {
    const id = await next();
    assert.notEqual(id, discarded);
    let rows = await seats(id);
    assert.equal(at(rows, "Alpha").match.tableNumber, 140);
    assert(table(rows, 201));
    if (n === 3) {
      const before = at(rows, "Bravo");
      const from = before.match.tableNumber;
      assert(from >= 201);
      await pending(id, n, rows);
      await change(ops, rows, from, 225);
      rows = await seats(id);
      assert.equal(table(rows, 225).match._id, before.match._id);
      assert.deepEqual(table(rows, 225).players, before.players);
      await pending(id, n, rows);
      await sheets(rows, "Round 3", true, "Bye");
    }
    await publish(id);
    await released(n, rows);
    if (n === 3) await sheets(rows, "Round 3", false, "Bye");
    await finish(id);
  }
  const quarter = await next();
  const bracket = await seats(quarter);
  console.log(
    "quarterfinals",
    bracket.map((r) => [
      r.match.bracketSeat,
      r.match.tableNumber,
      ...book.pair(r.players),
    ]),
  );
  assert.equal(at(bracket, "Alpha").match.tableNumber, 140);
  assert.equal(at(bracket, "Bravo").match.tableNumber, 203);
  await change(ops, bracket, 201, 203);
  const swapped = await seats(quarter);
  for (const [from, to] of [
    [201, 203],
    [203, 201],
    [202, 202],
    [140, 140],
  ]) {
    const before = table(bracket, from);
    const after = table(swapped, to);
    assert.equal(after.match._id, before.match._id);
    assert.equal(after.match.bracketSeat, before.match.bracketSeat);
    assert.deepEqual(after.players, before.players);
  }
  await pending(quarter, 6, swapped);
  await sheets(swapped, "Round 6 · Quarterfinals", true);
  await publish(quarter);
  await released(6, swapped);
  await sheets(swapped, "Round 6 · Quarterfinals", false);
  // score() gives the lower entry number the win. Advance by bracket
  // position, even when the higher numbered table belongs to an earlier seat.
  const bySeat = (rows) =>
    rows.toSorted((a, b) => a.match.bracketSeat - b.match.bracketSeat);
  const winners = bySeat(swapped).map((r) => book.pair(r.players)[0]);
  assert.equal(winners[0], 1);
  assert.equal(winners[3], 2);
  await finish(quarter);
  const registrationId = ids[winners[2] - 1];
  const { dropToken } = (await rosterPage()).find(
    (r) => r.registration._id === registrationId,
  );
  const review = await admin.query(registrations.getDropReview, {
    registrationId,
    expectedDropToken: dropToken,
  });
  await admin.mutation(registrations.dropRegistration, {
    registrationId,
    expectedDropToken: review.dropToken,
  });
  const semi = await next();
  const semis = await seats(semi);
  const [contest, walkover] = bySeat(semis);
  assert.deepEqual(
    book.pair(contest.players),
    winners.slice(0, 2).sort((a, b) => a - b),
  );
  assert.equal(contest.match.tableNumber, 140);
  assert.deepEqual(book.pair(walkover.players), [winners[3]]);
  assert(walkover.players[0].isBye);
  assert.equal(walkover.match.tableNumber, undefined);
  await pending(semi, 7, semis);
  await sheets(semis, "Round 7 · Semifinals", true, "Walkover");
  await publish(semi);
  await released(7, semis);
  await sheets(semis, "Round 7 · Semifinals", false, "Walkover");
  await finish(semi);
  const last = await next();
  const finals = await seats(last);
  assert.equal(finals.length, 1);
  assert.deepEqual(book.pair(table(finals, 140).players), [1, winners[3]]);
  await publish(last);
  await released(8, finals);
  await finish(last);
  await owner.mutation(api.tournaments.lifecycle.completeTournament, event);
  await request(roster, "Alpha", null, { clearOnly: true });
  assert.equal((await seats(last))[0].match.tableNumber, 140);
  assert.equal(
    (await rosterPage()).find((r) => r.registration._id === ids[0]).registration
      .fixedTable,
    undefined,
  );
  console.log("final at 140, request cleared");
}
