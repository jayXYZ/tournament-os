import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { api } from "../../packages/backend/convex/_generated/api.js";
import { browse } from "./browser.mjs";
import { local } from "./local.mjs";

const { lifecycle, registrations, decklists, rounds, player, publicResults } =
  api.tournaments;
const button = (root, name) => root.getByRole("button", { name, exact: true });
const card = (name, quantity = 1) => ({ name, quantity });
const companion = "Keruga, the Macrosage";
const boards = {
  maindeck: [card("Island", 60)],
  sideboard: [card(companion, 2)],
  companion,
};
const copied = {
  ...boards,
  maindeck: [...boards.maindeck, card("Lightning Bolt")],
};
const reason = "Private judge annotation";

async function prepare({ actor, approve, seed }) {
  const [staff, author, viewer] = ["Owner", "Alpha", "Bravo"].map(actor);
  const { organizationId } = await staff.mutation(
    api.organizations.createOrganizerOrganization,
    { name: "Deck Club" },
  );
  await approve(organizationId);
  async function create(name, format, enforceDecklistLegality) {
    const tournamentId = await staff.mutation(
      lifecycle.createTournamentWithPhases,
      {
        organizationId,
        name,
        format,
        enforceDecklistLegality,
        decklistRequired: true,
        playerCapacity: 16,
        startDate: Date.now() + 3600000,
        phases: [
          { phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 1 },
        ],
      },
    );
    const event = { tournamentId };
    await staff.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      decklistPublication: enforceDecklistLegality ? "start" : "private",
      decklistAudience: "registered",
    });
    await staff.mutation(lifecycle.updatePairingsAutoPublish, {
      ...event,
      autoPublishPairings: false,
    });
    await staff.mutation(lifecycle.publishTournament, event);
    return event;
  }
  const source = await create("Earlier Cup", "modern", false);
  const sourceId = await author.mutation(registrations.registerSelf, source);
  // The pilot catalog fixture expects a 16-seat field. Only the source needs padding.
  const ids = [sourceId];
  while (ids.length < 16)
    ids.push(
      await staff.mutation(registrations.addGuest, {
        ...source,
        displayName: "Guest " + ids.length,
      }),
    );
  await seed({ ...source, ids });
  await author.mutation(decklists.submitMyDecklist, {
    ...source,
    expectedRevision: 0,
    maindeck: [card("Forest", 60)],
    sideboard: [],
    rawText: "60 Forest",
  });
  await staff.mutation(decklists.correctDecklist, {
    registrationId: sourceId,
    expectedRevision: 1,
    reason,
    ...copied,
  });
  const event = await create("Player Cup", "pioneer", true);
  const destinationId = await author.mutation(
    registrations.registerSelf,
    event,
  );
  const viewerId = await viewer.mutation(registrations.registerSelf, event);
  await viewer.mutation(decklists.submitMyDecklist, {
    ...event,
    expectedRevision: 0,
    maindeck: [card("Mountain", 60)],
    sideboard: [],
  });
  const {
    tournament: { publicCode },
  } = await staff.query(lifecycle.getTournamentSetup, event);
  const inspect = (registrationId) =>
    staff.query(decklists.getDecklistForRegistration, {
      registrationId,
      now: Date.now(),
    });
  return {
    staff,
    author,
    viewer,
    event,
    publicCode,
    sourceId,
    destinationId,
    viewerId,
    inspect,
  };
}

async function reuse(
  open,
  { author, viewer, publicCode, sourceId, destinationId, viewerId, inspect },
) {
  const before = await inspect(sourceId);
  assert.partialDeepStrictEqual(before, {
    correctionReason: reason,
    revision: 2,
    decklist: {
      ...copied,
      verdict: {
        format: "modern",
        enforceDecklistLegality: false,
        status: "unverified",
      },
    },
    original: { rawText: "60 Forest" },
  });
  const selection = { sourceId, destinationId, now: Date.now() };
  assert.deepEqual(
    await author.query(decklists.getMyPreviousDecklist, selection),
    { ...copied, corrected: true },
  );
  assert.equal(
    await viewer.query(decklists.getMyPreviousDecklist, {
      ...selection,
      destinationId: viewerId,
    }),
    null,
  );
  const page = await open("Alpha", "/tournaments/" + publicCode + "/decklist");
  await button(page, "Use a previous decklist").click();
  await page.getByRole("button", { name: /Earlier Cup/ }).click();
  await expect(page.getByText("Includes staff corrections.")).toBeVisible();
  await button(page, "Copy to draft").click();
  await expect(page.getByLabel("Declared Companion")).toHaveValue(companion);
  await expect(page.getByText(/Format legality enforced/)).toBeVisible();
  await expect(page.locator("body")).not.toContainText(reason);
  const unsaved = async () =>
    assert.partialDeepStrictEqual(await inspect(destinationId), {
      revision: 0,
      decklist: null,
    });
  await unsaved();
  const submit = button(page, "Submit decklist");
  await submit.click();
  await expect(
    page.getByText(/Correct the illegal list.*Your draft is still here/),
  ).toBeVisible();
  await unsaved();
  // The same message in a toast covers the menu until it expires. Pointing at
  // it would keep it open, so wait before opening the menu.
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0, {
    timeout: 10000,
  });
  await button(page, "More actions for Lightning Bolt").click();
  await page.getByRole("menuitem", { name: "Remove", exact: true }).click();
  await expect(page.getByText("Draft · Unable to verify")).toBeVisible();
  await unsaved();
  await submit.click();
  await expect(page.getByText("On file · Unable to verify")).toBeVisible();
  const saved = await inspect(destinationId);
  assert.partialDeepStrictEqual(saved, {
    revision: 1,
    decklist: {
      ...boards,
      verdict: {
        format: "pioneer",
        enforceDecklistLegality: true,
        status: "unverified",
        revision: 1,
      },
    },
  });
  assert.deepEqual(
    saved.check.issues.map((issue) => issue.rule),
    ["companion"],
  );
  assert(!saved.decklist.corrected && !saved.decklist.rawText);
  assert.deepEqual(await inspect(sourceId), before);
  console.log(
    "Private corrected copy, Pioneer refusal, explicit submission, unchanged source",
  );
  await page.close();
}

async function visibleBoards(dialog, expected) {
  await expect(dialog.getByRole("status")).toHaveText("Alpha");
  for (const [title, cards] of [
    ["Maindeck", expected.maindeck],
    ["Sideboard", expected.sideboard],
  ]) {
    const section = dialog.locator("section").filter({ hasText: title });
    const total = cards.reduce((n, c) => n + c.quantity, 0);
    await expect(section.getByRole("heading")).toHaveText(title + " " + total);
    await expect(section.getByRole("listitem")).toHaveText(
      cards.map(
        ({ name, quantity }) =>
          quantity +
          name +
          (name === expected.companion ? " · 1 declared Companion" : ""),
      ),
    );
  }
  await expect(dialog).not.toContainText(reason);
}

async function pairing(
  open,
  { staff, event, publicCode, viewer, destinationId, inspect },
) {
  const start = () => staff.mutation(rounds.startTournament, event);
  const release = (roundId) =>
    staff.mutation(rounds.publishPairings, { roundId });
  const current = () => viewer.query(player.getMyCurrentMatch, event);
  const read = (link) => viewer.query(player.getOpponentDecklist, link);
  const roundId = await start();
  const path = "/tournaments/" + publicCode;
  const play = await open("Bravo", path + "/play", true);
  const label = "View opponent’s decklist";
  async function held() {
    await expect(play.getByText(/Round 1 pairings pending/)).toBeVisible();
    await expect(button(play, label)).toHaveCount(0);
    const view = await current();
    assert.equal(view.kind, "pairings_pending");
    assert.equal(view.opponent, undefined);
  }
  await held();
  const page = await open("Bravo", path);
  await button(page, "Decklists").click();
  const directory = page.getByRole("dialog", { name: "Decklists" });
  await button(directory, "Alpha").click();
  await visibleBoards(directory, boards);
  const selectedCode = () => new URL(page.url()).searchParams.get("decklist");
  const code = selectedCode();
  assert(code);
  const detail = (selected = selectedCode()) =>
    viewer.query(publicResults.getPublicDecklist, {
      publicCode,
      code: selected,
    });
  await page.reload();
  await visibleBoards(directory, boards);
  await release(roundId);
  await button(play, label).waitFor();
  const link = (await current()).opponent.decklist;
  await button(play, "Report result").press("Enter");
  const score = play.getByRole("dialog", { name: "Report match result" });
  const wins = score.locator('[aria-label="Fewer game wins for You"] + span');
  const trigger = button(score, label);
  await expect(trigger).toBeFocused();
  await play.keyboard.press("Tab");
  await expect(button(score, "More game wins for You")).toBeFocused();
  await play.keyboard.press("Enter");
  await play.keyboard.press("Shift+Tab");
  await play.keyboard.press("Shift+Tab");
  await expect(trigger).toBeFocused();
  await expect(wins).toHaveText("1");
  const reader = play.getByRole("dialog", { name: "Opponent’s decklist" });
  async function compare(expected, seat) {
    await visibleBoards(reader, expected);
    await visibleBoards(directory, expected);
    assert.deepEqual(await detail(), { name: "Alpha", ...expected });
    assert.deepEqual(await read(seat), { name: "Alpha", ...expected });
  }
  await play.keyboard.press("Enter");
  await expect(button(reader, "Close")).toBeFocused();
  await compare(boards, link);
  const corrected = {
    maindeck: [card("Forest", 60)],
    sideboard: [card(companion)],
  };
  const correct = (expectedRevision, cards) =>
    staff.mutation(decklists.correctDecklist, {
      registrationId: destinationId,
      expectedRevision,
      reason,
      ...cards,
    });
  await correct(1, corrected);
  assert.equal((await inspect(destinationId)).correctionReason, reason);
  await compare(corrected, link);
  await play.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(wins).toHaveText("1");
  await trigger.click();
  await visibleBoards(reader, corrected);
  await play.context().setOffline(true);
  await play.evaluate(() => window.disconnect());
  await play.waitForFunction(() => !window.connected());
  await expect(reader).toHaveCount(0);
  await expect(trigger).toHaveCount(0);
  await expect(wins).toHaveText("1");
  await expect(score).toBeFocused();
  await visibleBoards(directory, corrected);
  await play.context().setOffline(false);
  await play.waitForFunction(() => window.connected());
  await trigger.waitFor();
  await expect(reader).toHaveCount(0);
  await expect(wins).toHaveText("1");
  console.log(
    "Held directory, live correction, private reason, score after close and reconnect",
  );
  await trigger.click();
  await compare(corrected, link);
  await correct(2, { ...corrected, sideboard: [card("Unresolved card")] });
  await expect(reader).toHaveCount(0);
  await expect(trigger).toHaveCount(0);
  await expect(wins).toHaveText("1");
  await expect(directory.getByRole("status")).toHaveText(
    "This decklist is unavailable.",
  );
  await expect(directory.locator("section")).toHaveCount(0);
  assert.equal(await read(link), null);
  assert.equal(await detail(), null);
  await expect(score).toBeFocused();
  await correct(3, corrected);
  await trigger.waitFor();
  await expect(reader).toHaveCount(0);
  await expect(wins).toHaveText("1");
  const restored = (await current()).opponent.decklist;
  assert.equal(restored.matchId, link.matchId);
  assert.equal(await read(link), null);
  assert.equal(await detail(code), null);
  await expect(directory.getByRole("status")).toHaveText(
    "This decklist is unavailable.",
  );
  await button(directory, "All players").click();
  await button(directory, "Alpha").click();
  await visibleBoards(directory, corrected);
  assert.notEqual(selectedCode(), code);
  await trigger.click();
  await compare(corrected, restored);
  await staff.mutation(rounds.rewindLatestRound, event);
  await expect(play.getByText("Waiting for round one")).toBeVisible();
  await expect(play.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByText("This decklist is unavailable to you."),
  ).toBeVisible();
  await expect(directory).toHaveCount(0);
  assert.equal(await detail(), null);
  assert.equal(await read(restored), null);
  const next = await start();
  await held();
  await visibleBoards(directory, corrected);
  await release(next);
  await button(play, label).waitFor();
  const replacement = (await current()).opponent.decklist;
  assert.notEqual(replacement.matchId, restored.matchId);
  assert.equal(await read(restored), null);
  assert.equal(await read({ ...replacement, token: restored.token }), null);
  await expect(play.getByRole("dialog")).toHaveCount(0);
  await button(play, "Report result").click();
  await expect(wins).toHaveText("0");
  await trigger.click();
  await compare(corrected, replacement);
  await play.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await play.keyboard.press("Escape");
  await expect(button(play, "Report result")).toBeFocused();
  console.log(
    "Rewind revoked both reads, replacement rejected stale link and reset score",
  );
}
await local(async (env) => {
  const fixture = await prepare(env);
  await browse(env, async (open) => {
    await reuse(open, fixture);
    await pairing(open, fixture);
  });
});
