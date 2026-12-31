import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { api } from "../../packages/backend/convex/_generated/api.js";
import { browse } from "./browser.mjs";
import { local } from "./local.mjs";

const {
  lifecycle,
  registrations,
  rounds,
  decklists,
  timer,
  eventStaff,
  player,
  auditLog,
} = api.tournaments;
const keruga = "Keruga, the Macrosage";
const gyruda = "Gyruda, Doom of Depths";
const judgeReason = "Private judge call";
const button = (page, name) => page.getByRole("button", { name, exact: true });
const body = (page) => page.locator("body");
const paginationOpts = { cursor: null, numItems: 50 };

async function setup({ actor, approve, seed }) {
  const owner = actor("Owner");
  const { organizationId } = await owner.mutation(
    api.organizations.createOrganizerOrganization,
    { name: "Local deck checks" },
  );
  await approve(organizationId);
  await owner.mutation(api.organizations.inviteMember, {
    organizationId,
    email: "reviewer@field.invalid",
    role: "staff",
  });
  await actor("Reviewer").mutation(api.users.upsertMe, {});
  const create = async (name) => ({
    tournamentId: await owner.mutation(lifecycle.createTournament, {
      organizationId,
      name,
      format: "modern",
      startDate: Date.now() + 3600000,
      playerCapacity: 16,
      decklistRequired: true,
    }),
  });
  const sibling = await create("Sibling");
  const other = actor("Other");
  await other.mutation(api.users.upsertMe, {});
  await owner.mutation(eventStaff.assign, {
    ...sibling,
    role: "judge",
    code: await other.mutation(eventStaff.issueCode, {}),
  });
  const {
    page: [{ link: siblingLink }],
  } = await other.query(eventStaff.mine, { paginationOpts });
  assert.equal(
    (await other.query(eventStaff.board, { link: siblingLink })).name,
    "Sibling",
  );
  const event = await create("Deck review");
  await owner.mutation(lifecycle.updatePairingsAutoPublish, {
    ...event,
    autoPublishPairings: false,
  });
  await owner.mutation(lifecycle.publishTournament, event);
  const ids = [];
  // The pilot seed pairs entries 1 and 10 at table 2.
  const names = Array.from({ length: 16 }, (_, i) =>
    i === 0 ? "Alpha" : i === 9 ? "Bravo" : "Seat" + (i + 1),
  );
  for (const name of names) {
    const client = actor(name);
    await client.mutation(api.users.upsertMe, {});
    ids.push(await client.mutation(registrations.registerSelf, event));
  }
  await seed({ ...event, ids });
  for (const [name, land, companion] of [
    ["Alpha", "Island", keruga],
    ["Bravo", "Forest", gyruda],
  ]) {
    await actor(name).mutation(decklists.submitMyDecklist, {
      ...event,
      expectedRevision: 0,
      deckName: "Private " + name,
      companion,
      maindeck: [{ name: land, quantity: 60 }],
      sideboard: [
        { name: keruga, quantity: 2 },
        { name: gyruda, quantity: 1 },
      ],
    });
  }
  const roundId = await owner.mutation(rounds.startTournament, event);
  const rows = await owner.query(rounds.listRoundPairings, { roundId });
  const from = (n) => rows.find((r) => r.match.tableNumber === n);
  const target = from(2);
  const registrationIds = target.players.map((p) => p.playerId);
  assert.deepEqual(registrationIds.toSorted(), [ids[0], ids[9]].toSorted());
  const paper = from(1).players[0].playerId;
  await owner.mutation(decklists.setDecklistException, {
    registrationId: paper,
    expectedRevision: 0,
    exception: "paper",
  });
  const {
    tournament: { publicCode },
  } = await owner.query(rounds.getPairingsBoard, event);
  return {
    owner,
    event,
    publicCode,
    siblingLink,
    control: names[ids.indexOf(paper)],
    pairing: {
      roundId,
      matchId: target.match._id,
      tableNumber: 1,
      registrationIds,
    },
    occupant: from(1).match._id,
  };
}

async function check(page, number) {
  await button(page, "Manage table " + number).click();
  await page.getByRole("menuitem", { name: "Check decklists" }).click();
  const dialog = page.getByRole("dialog", {
    name: "Deck check · Table " + number,
  });
  await expect(dialog).toBeVisible();
  return dialog;
}

const privateData =
  /Private|Island|Forest|Keruga|Gyruda|maindeck|sideboard|companion|restriction|correctionReason/i;

async function checkClocks(
  { read, players, control, actor, event, pairing, occupant, endsAt },
  extra,
) {
  const { matchId } = pairing;
  const board = await read();
  assert.doesNotMatch(JSON.stringify(board), privateData);
  assert.partialDeepStrictEqual(
    board.round.tables.find((t) => t.table === 1),
    { minutes: extra, edit: null },
  );
  for (const { page, name } of players) {
    const affected = name !== control;
    const add = affected ? extra : 0;
    const client = actor(name);
    const current = await client.query(player.getMyCurrentMatch, event);
    assert.equal(current.match._id, affected ? matchId : occupant);
    assert.equal(current.match.tableNumber, affected ? 1 : 2);
    assert.equal(current.match.currentResultKind, null);
    assert.equal(current.opponent.decklist, undefined);
    assert.equal(
      await client.query(decklists.getTableDeckCheck, pairing),
      null,
    );
    assert.doesNotMatch(JSON.stringify(current), privateData);
    assert.deepEqual(
      current.match.timeExtension,
      add ? { extensionMs: add * 60000, overtimeCreditMs: 0 } : null,
    );
    await expect
      .poll(() => page.evaluate(() => window.live?.match))
      .toEqual(current.match);
    if (add) await expect(body(page)).toContainText("+" + add + " min");
    else await expect(body(page)).not.toContainText(/\+\d+ min/);
    const visible = await body(page).innerText();
    // The player's own submission summary legitimately includes its title.
    if (affected) assert(visible.includes("Private " + name));
    assert.doesNotMatch(visible.replace("Private " + name, ""), privateData);
    const [, min, sec] = visible.match(/(\d+):(\d\d)/);
    assert(
      Math.abs(
        Number(min) * 60 +
          Number(sec) -
          (endsAt - Date.now()) / 1000 -
          add * 60,
      ) < 3,
      "Unexpected countdown for " + name + " at +" + add + " minutes",
    );
  }
  console.log("player subscriptions and clocks passed, minutes", extra);
}

await local(async (env) => {
  const { owner, event, publicCode, siblingLink, control, pairing, occupant } =
    await setup(env);
  const { roundId, matchId } = pairing;
  const judge = env.actor("Visitor");
  const judgeId = await judge.mutation(api.users.upsertMe, {});
  const base = "/admin/tournaments/" + publicCode;
  await browse(env, async (open) => {
    const settings = await open("Owner", base + "/settings");
    const visitor = await open("Visitor", "/settings");
    await button(visitor, "Create staff code").click();
    await settings.getByLabel(/Judges can also/).check();
    await settings
      .getByLabel("Staff code", { exact: true })
      .fill(await visitor.locator("output").innerText());
    await button(settings, "Assign judge").click();
    await visitor.getByRole("link", { name: "Deck review · judge" }).click();
    await expect(body(visitor)).toContainText("Waiting for published pairings");
    const {
      page: [{ link }],
    } = await judge.query(eventStaff.mine, { paginationOpts });
    const sibling = await open("Visitor", "/staff/" + siblingLink);
    await expect(body(sibling)).toContainText("This assignment is unavailable");
    await sibling.close();
    const players = [];
    for (const name of ["Alpha", "Bravo", control]) {
      const page = await open(name, "/tournaments/" + publicCode + "/play");
      await expect(body(page)).toContainText("Round 1 pairings pending");
      players.push({ name, page });
    }
    await owner.mutation(rounds.changeTable, {
      roundId,
      matchId,
      from: 2,
      to: 1,
      expectedOccupant: occupant,
      expectedRevision: 0,
    });
    assert.equal((await judge.query(eventStaff.board, { link })).round, null);
    await owner.mutation(rounds.publishPairings, { roundId });
    await owner.mutation(timer.startTimer, { ...event, durationMs: 3000000 });
    const manager = await open("Owner", base + "/pairings");
    const missing = await check(manager, 2);
    await expect(
      missing.locator("section").filter({ hasText: control }),
    ).toContainText("Staff recorded a paper decklist.");
    await expect(missing).toContainText("No decklist submitted.");
    // Close immediately and click through to a different table. A lingering
    // menu pointer lock can leave keyboard focus working but block clicks.
    await manager.keyboard.press("Escape");
    await expect(missing).toHaveCount(0);
    await expect(button(manager, "Manage table 2")).toBeFocused();
    const review = await check(manager, 1);
    const alpha = review.locator("section").filter({ hasText: "Alpha" });
    const bravo = review.locator("section").filter({ hasText: "Bravo" });
    await expect(alpha).toContainText("Declared Companion · " + keruga);
    await expect(alpha).toContainText("mana value 3 or greater and land cards");
    await expect(bravo).toContainText("Declared Companion · " + gyruda);
    await expect(bravo).toContainText("Verify the Companion ability");
    for (const seat of [alpha, bravo]) {
      await expect(seat).toContainText("Maindeck 60");
      await expect(seat).toContainText("Sideboard 3");
      await expect(seat.getByRole("listitem")).toHaveText([
        "60" + (seat === alpha ? "Island" : "Forest"),
        "2" + keruga,
        "1" + gyruda,
      ]);
    }
    console.log(
      "held, sibling, moved seats, paper, missing and both Companions passed",
    );
    await button(review, "Add time extension").click();
    await manager.getByLabel("Minutes", { exact: true }).fill("9");
    const staff = await open("Reviewer", base + "/registrations");
    await staff
      .getByRole("row")
      .filter({ hasText: "Alpha" })
      .getByRole("button", { name: /View decklist/ })
      .click();
    await staff
      .getByLabel("Declared Companion", { exact: true })
      .selectOption(gyruda);
    await staff.getByLabel("Reason for correction").fill("Private correction");
    await button(staff, "Save correction").click();
    await expect(review).toContainText("A decklist changed");
    await expect(alpha).toContainText("Declared Companion · " + gyruda);
    await expect(alpha).toContainText("Revision 2");
    await expect(alpha).toContainText("Sideboard 3");
    await expect(alpha).not.toContainText("mana value");
    await expect(alpha).toContainText("Verify the Companion ability");
    const latest = await owner.query(decklists.getTableDeckCheck, pairing);
    const corrected = latest.players.find((p) => p.playerName === "Alpha");
    assert.equal(corrected.revision, 2);
    assert.deepEqual(corrected.list.sideboard, [
      { name: keruga, quantity: 2 },
      { name: gyruda, quantity: 1 },
    ]);
    await expect(manager.getByLabel("Minutes", { exact: true })).toHaveCount(0);
    await expect(review).not.toContainText("Private");
    await staff.close();
    const read = () => judge.query(eventStaff.board, { link });

    assert.equal(await judge.query(decklists.getTableDeckCheck, pairing), null);
    assert.equal(
      await judge.query(lifecycle.getManagedTournament, { publicCode }),
      null,
    );
    const search = visitor.getByRole("searchbox");
    await search.fill("Alpha");
    await expect(body(visitor)).toContainText("Alpha");
    await expect(body(visitor)).toContainText("Bravo");
    await expect(body(visitor)).not.toContainText(/decklist/i);
    assert.doesNotMatch(await body(visitor).innerText(), privateData);
    await button(review, "Add time extension").click();
    const minutes = manager.getByLabel("Minutes", { exact: true });
    await expect(minutes).toHaveValue("5");
    await visitor.locator("summary").filter({ hasText: "Grant time" }).click();
    await visitor.getByLabel("Extra minutes").fill("7");
    await visitor.getByLabel("Private reason").fill(judgeReason);
    await button(visitor, "Grant time").click();
    await expect(body(visitor)).toContainText("+7 min");
    await expect(body(visitor)).not.toContainText(/Grant time|Private/);
    await expect(
      manager.getByRole("alert").filter({ hasText: "This match changed" }),
    ).toBeVisible();
    await expect(button(manager, "Add extension")).toBeDisabled();
    await button(manager, "Load current").click();
    await expect(minutes).toHaveValue("7");
    await expect(manager.getByLabel("Reason (optional)")).toHaveValue(
      judgeReason,
    );
    console.log("correction and competing judge grant passed");
    const { endsAt } = (await owner.query(rounds.getPairingsBoard, event))
      .tournament.roundTimer;
    const clocks = (extra) =>
      checkClocks(
        {
          read,
          players,
          control,
          actor: env.actor,
          event,
          pairing,
          occupant,
          endsAt,
        },
        extra,
      );
    await clocks(7);
    await minutes.fill("8");
    await button(manager, "Save extension").click();
    await expect(body(visitor)).toContainText("+8 min");
    await clocks(8);
    await button(review, "Edit time extension").click();
    await button(manager, "Remove extension").click();
    await expect(body(visitor)).not.toContainText("+8 min");
    await clocks(0);
    await expect(body(visitor)).not.toContainText("Grant time");
    await button(review, "Add time extension").click();
    await button(manager, "Add extension").click();
    await expect(body(visitor)).toContainText("+5 min");
    await clocks(5);
    await search.fill(control);
    await visitor.locator("summary").filter({ hasText: "Grant time" }).click();
    await visitor.getByLabel("Extra minutes").fill("3");
    const edit = (await read()).round.tables.find((t) => t.table === 2).edit;
    assert.equal(edit.matchId, occupant);
    await button(settings, "Revoke access").click();
    await expect(body(visitor)).toContainText("This assignment is unavailable");
    await expect(visitor.locator("form")).toHaveCount(0);
    await expect(body(visitor)).not.toContainText(control);
    assert.equal(await read(), null);
    await assert.rejects(
      judge.mutation(eventStaff.grantTime, {
        link,
        ...edit,
        minutes: 3,
        reason: judgeReason,
      }),
      /Unauthorized/,
    );
    await expect(review).toContainText("Revision 2");
    await visitor.reload();
    await expect(body(visitor)).toContainText("This assignment is unavailable");
    const { page } = await owner.query(auditLog.listAuditEvents, {
      ...event,
      paginationOpts,
    });
    const changes = page
      .filter((r) => r.event.type === "match_time_extension_changed")
      .reverse();
    assert.equal(changes[0].actorUserId, judgeId);
    assert.equal(changes[0].event.reason, judgeReason);
    assert.deepEqual(
      changes.map((r) => [
        r.actorRole,
        r.event.tableNumber,
        r.event.extensionMs,
      ]),
      [
        ["judge", 1, 420000],
        ["organizer", 1, 480000],
        ["organizer", 1, null],
        ["organizer", 1, 300000],
      ],
    );
    console.log("revocation and audit passed");
  });
});
