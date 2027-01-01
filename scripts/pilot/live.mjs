import { print } from "./browser.mjs";
import { expect } from "@playwright/test";
import assert from "node:assert/strict";
import { api } from "../../packages/backend/convex/_generated/api.js";
import { checkSheet } from "./paper.mjs";
import { preview } from "./event.mjs";
const {
  lifecycle,
  rounds,
  player,
  publicResults,
  timer,
  conduct,
  adjudication,
} = api.tournaments;
export async function live(env, open, fixture) {
  const {
    a,
    owner,
    admin,
    second,
    other,
    organizationId,
    sibling,
    publicCode,
    event,
    book,
    ids,
    seats,
    first,
    matchId,
    swap,
    admit,
    publish,
    spectator,
    rosterPage,
  } = fixture;
  const base = "/admin/tournaments/" + publicCode;
  const play = "/tournaments/" + publicCode + "/play";
  const alpha = await open("Alpha", play);
  await expect(alpha.getByText(/Round 1 pairings pending/)).toBeVisible();
  const held = async () => {
    await alpha.waitForFunction(() => window.live?.kind === "pairings_pending");
    assert.equal(
      await alpha.evaluate(() => window.live.match ?? window.live.opponent),
      undefined,
    );
    assert.doesNotMatch(
      await alpha.locator("body").innerText(),
      /Table [12]|Guest10/,
    );
    const current = await a.query(player.getMyCurrentMatch, event);
    assert.equal(current.kind, "pairings_pending");
    assert.equal(current.match ?? current.opponent, undefined);
    assert.deepEqual(await a.query(player.getMyMatchHistory, event), []);
    await assert.rejects(
      a.query(rounds.getPairingsBoard, event),
      /Unauthorized/,
    );
    assert.partialDeepStrictEqual(
      await spectator.query(publicResults.getPublicMatches, {
        publicCode,
        roundId: first,
      }),
      { round: null, matches: [] },
    );
  };
  await held();
  const swapped = await swap();
  await held();
  const manager = await open("Owner", base + "/pairings");
  const before = await print(manager, "By table");
  checkSheet(before, "By table", swapped, book.number);
  const late = await admit();
  assert.deepEqual(await seats(first), swapped);
  const after = await print(manager, "By table");
  checkSheet(after, "By table", swapped, book.number);
  await held();
  const now = () => alpha.evaluate(() => performance.now());
  const startTime = await now();
  await publish(first);
  const ack = await now();
  const card = alpha.locator('[aria-label="Current match"]');
  const title = card
    .locator('[data-slot="card-title"]')
    .filter({ hasText: "Guest10" });
  try {
    await expect(title).toBeVisible({ timeout: 4500 });
    const end = await now();
    assert.equal(await title.innerText(), "Table 1\nvs Guest10");
    const { time, ...value } = await alpha.evaluate(() => window.live);
    console.log("release", ack - startTime, time - startTime, end - startTime);
    assert.partialDeepStrictEqual(value, {
      kind: "match",
      match: { _id: matchId, tableNumber: 1 },
      opponent: { registrationId: ids[9], name: "Guest10" },
    });
    assert(time >= startTime && time <= end && end - startTime <= 4500);
  } catch (error) {
    // Preserve the last synthetic assignment before teardown, without tokens.
    console.error("Release failed", {
      ackMs: ack - startTime,
      query: await alpha.evaluate(() => ({
        kind: window.live?.kind,
        table: window.live?.match?.tableNumber,
        opponent: window.live?.opponent?.name,
        time: window.live?.time,
      })),
      card: await card.allInnerTexts(),
    });
    throw error;
  }
  await owner.mutation(timer.startTimer, { ...event, durationMs: 3000000 });
  const ops = await open("StaffA", base + "/pairings");
  const button = (p, name) => p.getByRole("button", { name, exact: true });
  async function menu(p, control, name) {
    await button(p, "Manage " + control).click();
    await p.getByRole("menuitem", { name, exact: true }).click();
  }
  await menu(ops, "table 1", "Add time extension");
  await button(ops, "Add extension").click();
  await expect(alpha.locator("body")).toContainText("54:");
  await expect(alpha.locator("body")).toContainText("+5 min");
  assert.equal(
    (await a.query(player.getMyCurrentMatch, event)).match.timeExtension
      .extensionMs,
    300000,
  );
  assert((await seats(first)).every((r) => !r.match.currentResultRevisionId));
  await expect(alpha.locator("body")).toContainText(
    "Staff corrected this list — 60 main · 1 side",
  );
  await manager.goto(base + "/pairings");
  await expect(manager.locator("body")).toContainText("+5");
  const { endsAt } = (await owner.query(rounds.getPairingsBoard, event))
    .tournament.roundTimer;
  const until = new Date(endsAt + 300000).toLocaleTimeString("en-US", {
    timeZone: "America/New_York",
    hour: "numeric",
    minute: "2-digit",
  });
  await expect(manager.locator("body")).toContainText("ends " + until);
  assert.deepEqual(await env.counts(), [0, 0]);
  const facts = {
    category: "procedure",
    severity: "minor",
    infraction: "Late slip",
    ruling: "Synthetic marker",
  };
  async function form(page) {
    await menu(page, "table 1", "Record warning or penalty");
    await page.getByRole("button", { name: /Alpha · Entry/ }).click();
    for (const [key, value] of Object.entries(facts)) {
      const field = page.locator("[name=" + key + "]");
      if (["category", "severity"].includes(key))
        await field.selectOption(value);
      else await field.fill(value);
    }
  }
  await form(ops);
  await button(ops, "Record warning").click();
  await expect(ops.getByRole("dialog")).toHaveCount(0);
  const history = await open("StaffB", base + "/registrations");
  await menu(history, "Alpha", "Conduct history");
  await expect(history.getByText(/Synthetic marker/)).toBeVisible();
  const review = await open("StaffB", base + "/pairings");
  await form(review);
  await review.locator("[name=penalty]").selectOption("dq");
  await button(review, "Review penalty").click();
  await review.locator("#dq-reason").fill("Fixture");
  await button(review, "Review disqualification").click();
  await expect(review.getByRole("alertdialog")).toBeVisible();
  const subject = { ...event, registrationId: ids[0] };
  const read = (client) =>
    client.mutation(conduct.history, {
      ...subject,
      paginationOpts: { numItems: 10, cursor: null },
    });
  const current = () => second.query(player.getMyCurrentMatch, event);
  const access = await second.query(conduct.session, subject);
  assert.equal(access.matchId, matchId);
  const { membership } = await second.query(api.organizations.getById, {
    organizationId,
  });
  const decision = { kind: "dq", registrationId: ids[0], reason: "Fixture" };
  const apply = await preview(second, decision);
  const snapshot = async () => [
    await env.counts(),
    await current(),
    await seats(first),
    await rosterPage(),
  ];
  const saved = await snapshot();
  assert.deepEqual(saved[0], [1, 1]);
  assert.equal(saved[1].kind, "match");
  const playerPage = await open("StaffB", play);
  await expect(playerPage.getByText("vs Guest14")).toBeVisible();
  assert(saved[2].every((r) => !r.match.currentResultRevisionId));
  await env.remove({ organizationId, membershipId: membership._id });
  for (const p of [history, review]) {
    await expect(p.getByText("Tournament not found")).toBeVisible();
    await expect(
      p.getByRole("dialog").or(p.getByRole("alertdialog")),
    ).toHaveCount(0);
  }
  for (const [name, client] of [
    ["StaffB", second],
    ["Other", other],
  ]) {
    for (const path of ["/registrations", "/pairings"]) {
      const direct = await open(name, base + path);
      await expect(direct.getByText("Tournament not found")).toBeVisible();
      await direct.close();
    }
    assert.equal(
      await client.query(lifecycle.getManagedTournament, { publicCode }),
      null,
    );
    assert.equal(await client.query(conduct.session, subject), null);
    await assert.rejects(read(client), /Unauthorized/);
    assert.equal(
      (
        await client.query(api.organizations.getById, {
          organizationId: sibling,
        })
      ).membership.role,
      "staff",
    );
  }
  await assert.rejects(
    second.mutation(conduct.record, {
      ...subject,
      facts,
      matchId,
      penalty: { apply },
    }),
    /Unauthorized/,
  );
  await assert.rejects(
    second.mutation(adjudication.record, apply),
    /Unauthorized/,
  );
  await assert.rejects(
    second.mutation(conduct.record, { ...subject, facts, matchId }),
    /Unauthorized/,
  );
  assert.deepEqual(await snapshot(), saved);
  await expect(playerPage.getByText("vs Guest14")).toBeVisible();
  await playerPage.close();
  assert.equal((await read(admin)).page.length, 1);
  for (const page of [review, history, ops]) await page.close();

  return { base, alpha, manager, swapped, late, read, facts };
}
