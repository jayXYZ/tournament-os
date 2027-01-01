import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { api } from "../../packages/backend/convex/_generated/api.js";
import { browse } from "./browser.mjs";
import { local } from "./local.mjs";

const {
  lifecycle,
  registrations,
  registrationFields,
  rounds,
  decklists,
  invites,
  eventStaff,
} = api.tournaments;
const zone = "America/Los_Angeles";
const address = "Weekly Hall, 1 Sample Way, Los Angeles, CA 90001, US";
const fields = { publisher: "required", eligibility: "required" };
const answers = { publisherId: "SYN-0042", eligible: true };
const button = (root, name) => root.getByRole("button", { name, exact: true });
const spring = {
  name: "Spring Swiss",
  date: "2030-03-03",
  next: "2030-03-10",
  before: "-08:00",
  after: "-07:00",
  label: "March 10",
  abbr: "PDT",
  invalid: "02:30",
};
const fall = {
  name: "Fall Swiss",
  date: "2030-10-27",
  next: "2030-11-03",
  before: "-07:00",
  after: "-08:00",
  label: "November 3",
  abbr: "PST",
  invalid: "01:30",
  paid: true,
};

async function createSources(page, owner, organizationId) {
  const dialog = page.getByRole("dialog");
  const form = page.locator("form");
  const link = (name) => page.getByRole("link", { name, exact: true });
  // Copying must keep a dynamic phase unresolved, which no Swiss-only
  // structure has.
  const dynamicRounds = async () => {
    await form.getByRole("tab", { name: "Advanced" }).click();
    await form.getByLabel("Rounds", { exact: true }).click();
    await page.getByRole("option", { name: "Dynamic rounds" }).click();
  };
  await link("Create new tournament").click();
  await dynamicRounds();
  await form.locator("#tournament-name").fill(spring.name);
  await form.locator("#tournament-venue").selectOption("new");
  await form.locator("#tournament-zone").selectOption(zone);
  for (const [key, value] of Object.entries({
    name: "Weekly Hall",
    street: "1 Sample Way",
    city: "Los Angeles",
    region: "CA",
    postalCode: "90001",
    country: "US",
  }))
    await form.locator("#tournament-venue-" + key).fill(value);
  await form.locator("#tournament-start").fill(spring.date + "T22:30");
  await button(form, "Create").click();
  await expect(link("Create new tournament")).toBeVisible();
  const list = {
    organizationId,
    paginationOpts: { cursor: null, numItems: 10 },
  };
  const {
    page: [venue],
  } = await owner.query(api.venues.list, list);
  await page.goto("/admin/conventions");
  await button(page, "Create new convention").click();
  await dialog.locator("#convention-name").fill("Autumn Convention");
  await dialog.locator("#convention-start").fill(fall.date + "T22:30");
  await dialog
    .locator("#convention-venue")
    .selectOption({ label: address + " (" + zone + ")" });
  await expect(dialog).toContainText("Times are in " + zone);
  await expect(dialog.locator("#convention-start")).toHaveValue(
    fall.date + "T22:30",
  );
  await dialog.locator("#convention-end").fill(fall.next + "T23:30");
  await button(dialog, "Create").click();
  await expect(dialog).toBeHidden();
  const {
    page: [parent],
  } = await owner.query(api.conventions.lifecycle.listForOrganization, list);
  await page.goto("/admin/conventions/" + parent.publicCode + "/events");
  await link("Create event").click();
  await dynamicRounds();
  await expect(form.locator("#tournament-venue")).toHaveValue(venue._id);
  await expect(form).toContainText("Times are in " + zone);
  await expect(form.locator("#tournament-start")).toHaveValue(
    fall.date + "T22:30",
  );
  await form.locator("#tournament-name").fill(fall.name);
  await button(form, "Create").click();
  // The form's breadcrumb is also a "Create event" link.
  await page.waitForURL("**/events");
  const { page: sources } = await owner.query(lifecycle.listForOrganization, {
    ...list,
    lifecycle: "setup",
  });
  assert.equal(sources.length, 2);
  assert.equal((await owner.query(api.venues.list, list)).page.length, 1);
  return { sources, venue, parent };
}

async function play(owner, actor, event) {
  const judge = actor("Judge");
  await judge.mutation(api.users.upsertMe, {});
  const code = await judge.mutation(eventStaff.issueCode, {});
  await owner.mutation(eventStaff.assign, { ...event, code, role: "judge" });
  for (let i = 1; i <= 4; i++) {
    const player = actor("Player" + i);
    const registrationId = await player.mutation(registrations.registerSelf, {
      ...event,
      answers: { ...answers, publisherId: answers.publisherId + i },
    });
    if (i !== 1) continue;
    const { answerId } = await player.query(registrationFields.mine, {
      registrationId,
    });
    await player.mutation(registrationFields.decide, {
      registrationId,
      answerId,
      revision: 0,
      decision: "share",
    });
    await owner.mutation(registrations.setFixedTable, {
      registrationId,
      table: 42,
      expectedTable: null,
    });
    await player.mutation(decklists.submitMyDecklist, {
      ...event,
      expectedRevision: 0,
      maindeck: [{ name: "Mountain", quantity: 60 }],
      sideboard: [],
    });
  }
  const roundId = await owner.mutation(rounds.startTournament, event);
  const pairs = await owner.query(rounds.listRoundPairings, { roundId });
  assert.deepEqual(
    pairs.map((p) => p.match.tableNumber).sort((a, b) => a - b),
    [31, 42],
  );
  for (const { match, players } of pairs)
    await owner.mutation(rounds.recordMatchResult, {
      matchId: match._id,
      playerOneRegistrationId: players[0].playerId,
      playerTwoRegistrationId: players[1].playerId,
      playerOneGameWins: 2,
      playerTwoGameWins: 1,
      gameDraws: 0,
      expectedResultRevisionId: null,
    });
  await owner.mutation(rounds.completeRound, { roundId });
  const { token } = await owner.query(rounds.previewStandings, { roundId });
  await owner.mutation(rounds.releaseStandings, {
    roundId,
    expectedToken: token,
  });
}

async function copy(page, source, week) {
  await page.goto("/admin/tournaments/" + source.publicCode + "/settings");
  await button(page, "Copy event").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(address);
  await expect(dialog).toContainText("Starts at 22:30 in " + zone);
  await expect(dialog).toContainText("Starting table 31");
  await expect(dialog).toContainText(
    "Publisher ID required · Eligibility required",
  );
  if (week.paid)
    await expect(dialog).toContainText("Stays in the same convention");
  const date = dialog.getByLabel("New date");
  const review = dialog.getByRole("checkbox");
  const submit = button(dialog, "Create draft");
  const deck = dialog.getByLabel("Decklist deadline");
  await expect(date).toHaveValue(week.next);
  await expect(deck).toHaveValue(week.next + "T21:30");
  await expect(submit).toBeDisabled();
  await deck.fill(week.next + "T20:55");
  await review.click();
  await expect(submit).toBeEnabled();
  await date.fill(week.date);
  await expect(submit).toBeDisabled();
  await date.fill(week.next);
  await expect(review).not.toBeChecked();
  await expect(submit).toBeDisabled();
  await expect(deck).toHaveValue(week.next + "T21:30");
  if (week.paid)
    await expect(dialog.getByLabel("Refund deadline")).toHaveValue(
      week.next + "T20:30",
    );
  // These wall times have zero (March) or two (November) instants.
  await deck.fill(week.next + "T" + week.invalid);
  await review.click();
  await submit.click();
  await expect(
    page.getByText(/decklist deadline is skipped or repeated/),
  ).toBeVisible();
  await deck.fill(week.next + "T21:45");
  await expect(submit).toBeDisabled();
  await review.click();
  await submit.click();
  await page.waitForURL("**/settings");
  await expect(page.locator("#settings-start")).toHaveValue(
    week.next + "T22:30",
  );
  await expect(page.locator("#settings-decklist-deadline")).toHaveValue(
    week.next + "T21:45",
  );
  return new URL(page.url()).pathname.split("/").at(-2);
}

async function discover(reader, owner, { tournamentId, publicCode }) {
  // Start from a shared single-day filter for Monday in New York.
  const from = Date.parse("2030-11-04T00:00-05:00");
  await reader.goto("/?from=" + from + "&to=" + (from + 86400000 - 1));
  await expect(
    button(reader, "Start date (your time): Nov 4, 2030"),
  ).toBeVisible();
  await button(reader, "Filter by format").click();
  await reader.getByRole("checkbox", { name: "Standard" }).click();
  await reader.keyboard.press("Escape");
  const rows = reader.locator("tbody tr");
  // The schedule leaves out an invite-only event, and gains it live.
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: fall.name })).toHaveCount(0);
  await owner.mutation(lifecycle.updateTournamentSetup, {
    tournamentId,
    inviteOnly: false,
  });
  await expect(rows).toHaveCount(3);
  await reader.getByLabel("Filter by city").fill("los   ANGELES");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Early Standard");
  await button(reader, "Load more events").click();
  await expect(rows).toHaveCount(2);
  const row = rows.filter({ hasText: fall.name });
  await expect(row).toContainText("Venue · Nov 3, 2030, 10:30 PM PST");
  await expect(row).toContainText("Your time · Nov 4, 2030, 1:30 AM EST");
  await row.getByRole("link").click();
  await reader.waitForURL("**/tournaments/" + publicCode);
}

async function prepareSource({ owner, actor, seed, beginOrder }, source, week) {
  const event = { tournamentId: source._id };
  const personalInvitation = week.paid ? await seed(event) : undefined;
  const start = Date.parse(week.date + "T22:30" + week.before);

  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    registrationFields: { expected: null, next: fields },
    decklistRequired: true,
    enforceDecklistLegality: false,
    decklistDeadline: start - 3600000,
    reviewStandings: true,
    ...(week.paid && {
      entryFeeCents: 1000,
      refundDeadline: start - 7200000,
      inviteOnly: true,
    }),
  });
  await owner.mutation(lifecycle.setStartingTable, {
    ...event,
    table: 31,
    expectedTable: null,
  });
  await owner.mutation(lifecycle.publishTournament, event);
  const originalLink = await owner.mutation(invites.createInviteLink, event);
  if (week.paid) {
    const order = await beginOrder({
      ...event,
      answers,
      personalInvitation,
    });
    assert.equal(order.kind, "checkout");
  } else await play(owner, actor, event);
  const before = await owner.query(lifecycle.getTournamentSetup, event);
  if (!week.paid) assert.equal(before.phases[0].phaseTotalRounds, 2);
  return { personalInvitation, originalLink, before };
}

async function checkDraft(
  { owner, actor, venue, parent },
  week,
  publicCode,
  before,
) {
  const source = before.tournament;
  const event = { tournamentId: source._id };
  assert.equal(
    source.startDate,
    Date.parse(week.date + "T22:30" + week.before),
  );
  assert.notEqual(publicCode, source.publicCode);
  const { tournament } = await owner.query(lifecycle.getManagedTournament, {
    publicCode,
  });
  const target = { tournamentId: tournament._id };
  const newStart = Date.parse(week.next + "T22:30" + week.after);
  assert.partialDeepStrictEqual(tournament, {
    organizationId: source.organizationId,
    name: week.name,
    lifecycle: "setup",
    visibility: "public",
    isTestEvent: false,
    format: "standard",
    venue: venue.address,
    venueId: venue._id,
    timeZone: zone,
    startDate: newStart,
    decklistRequired: true,
    decklistDeadline: newStart - 45 * 60000,
    enforceDecklistLegality: false,
    startingTable: 31,
    registrationFields: fields,
    reviewStandings: true,
    confirmedRegistrationCount: 0,
    ...(week.paid && {
      conventionId: parent._id,
      entryFeeCents: 1000,
      refundDeadline: newStart - 7200000,
      inviteOnly: true,
    }),
  });
  const { phases } = await owner.query(lifecycle.getTournamentSetup, target);
  assert.partialDeepStrictEqual(phases[0], {
    phaseStatus: "upcoming",
    phaseRoundMode: "dynamic",
    phaseTotalRounds: null,
  });
  assert.notEqual(phases[0]._id, before.phases[0]._id);
  assert.deepEqual(
    await owner.query(lifecycle.getTournamentSetup, event),
    before,
  );

  assert.equal(
    await actor().query(lifecycle.getPublicTournament, { publicCode }),
    null,
  );
  assert.equal(await owner.query(invites.getInviteLink, target), null);
  return tournament;
}

async function publishAndCheck(
  { owner, actor, open, page, beginOrder },
  week,
  tournament,
  { before, originalLink, personalInvitation },
) {
  const target = { tournamentId: tournament._id };
  const { publicCode } = tournament;
  const fresh = await owner.mutation(invites.createInviteLink, target);
  assert.notEqual(fresh, originalLink);
  await button(page, "Publish").click();
  await button(page.getByRole("alertdialog"), "Publish").click();
  await expect(
    page.getByText("Tournament published.", { exact: true }),
  ).toBeVisible();
  for (const [code, expected] of [
    [originalLink, before.tournament.publicCode],
    [fresh, publicCode],
  ])
    assert.equal(
      (await actor().query(invites.resolveJoinCode, { code })).publicCode,
      expected,
    );
  const reader = await open(null, "/tournaments/" + publicCode);
  await expect(reader.getByText(address, { exact: true })).toBeVisible();
  const body = reader.locator("body");
  const time = (clock) =>
    `Sunday, ${week.label}, 2030 at ${clock} PM ${week.abbr} (${zone})`;
  await expect(body).toContainText(time("10:30"));
  await expect(body).toContainText(time("9:45"));
  await expect(body).toContainText("0 of 32 registered");
  await expect(body).toContainText(
    "Pairings and standings appear here when released.",
  );
  await expect(body).not.toContainText("SYN-0042");
  const details = await actor().query(lifecycle.getPublicTournament, {
    publicCode,
  });
  assert.equal(details.tournament.venueId, undefined);
  assert.equal(details.convention, null);
  assert(!JSON.stringify(details).includes(answers.publisherId));
  if (week.paid) {
    await expect(body).toContainText(time("8:30"));
    await expect(body).not.toContainText("Autumn Convention");
    for (const [grant, refusal] of [
      [{ inviteCode: fresh }, /Use your personal invitation/],
      [{ personalInvitation }, /invitation is unavailable/],
    ]) {
      const attempt = { ...target, answers, ...grant };
      await assert.rejects(
        actor("Buyer").mutation(registrations.registerSelf, attempt),
        refusal,
      );
      await assert.rejects(beginOrder(attempt), refusal);
    }
    const original = await actor("Buyer").mutation(
      lifecycle.openPersonalInvitation,
      {
        reference: personalInvitation,
      },
    );
    assert.equal(
      original?.event.tournament.publicCode,
      before.tournament.publicCode,
    );
    const buyer = await open("Buyer", "/tournaments/" + publicCode);
    await expect(
      buyer.getByText(/Invite only. Open your personal invitation/),
    ).toBeVisible();
    await discover(reader, owner, { ...target, publicCode });
  }
}

await local(
  async (env) => {
    const { actor } = env;
    const owner = actor("Owner");
    const { organizationId } = await owner.mutation(
      api.organizations.createOrganizerOrganization,
      { name: "Weekly Club" },
    );
    await env.approve(organizationId);
    await browse(env, async (open) => {
      const page = await open("Owner", "/admin");
      const events = await createSources(page, owner, organizationId);
      const context = { ...env, ...events, owner, open, page };
      for (const week of [spring, fall]) {
        const source = events.sources.find((s) => s.name === week.name);
        const prepared = await prepareSource(context, source, week);
        const activity = await env.activity();
        if (week.paid) {
          assert.deepEqual(activity.paymentOrders, [source._id]);
          assert.deepEqual(activity.personalInvitations, [source._id]);
          assert.equal(activity.registrationAnswers.at(-1), source._id);
        } else {
          for (const [table, ids] of Object.entries(activity)) {
            if (["paymentOrders", "personalInvitations"].includes(table))
              continue;
            assert(ids.length && ids.every((id) => id === source._id), table);
          }
        }
        const publicCode = await copy(page, source, week);
        const tournament = await checkDraft(
          context,
          week,
          publicCode,
          prepared.before,
        );
        assert.deepEqual(await env.activity(), activity);
        await publishAndCheck(context, week, tournament, prepared);
        assert.deepEqual(await env.activity(), activity);
        console.log(
          week.name,
          new Date(tournament.startDate).toISOString(),
          "passed",
        );
      }
    });
  },
  { weekly: true },
);
