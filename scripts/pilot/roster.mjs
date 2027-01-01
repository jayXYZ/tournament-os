import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { expect } from "@playwright/test";
import { api } from "../../packages/backend/convex/_generated/api.js";
import { browse } from "./browser.mjs";
import { local } from "./local.mjs";

const { lifecycle, registrations, registrationFields } = api.tournaments;
const button = (root, name) => root.getByRole("button", { name, exact: true });
const email = (name) => name.toLowerCase() + "@field.invalid";
const answers = (name) => ({ publisherId: "SYN-" + name, eligible: true });
const confirmed = (page) =>
  page.getByText("You're registered", { exact: true });
const ticket = (page, n) => page.getByText("Ticket " + n + ". Check back");
const accept = (page) =>
  page.getByRole("button", { name: /^Accept invitation/ });
const details = (page) => page.getByText(/^My registration details/);

async function confirm(page, label) {
  await button(page, label).click();
  await button(page.getByRole("alertdialog"), label).click();
}

async function setup(owner, approve) {
  const { organizationId } = await owner.mutation(
    api.organizations.createOrganizerOrganization,
    { name: "Local Club" },
  );
  await approve(organizationId);
  const tournamentId = await owner.mutation(lifecycle.createRegistrationEvent, {
    organizationId,
    name: "Private roster",
    playerCapacity: 2,
    startDate: Date.now() + 3600000,
  });
  const event = { tournamentId };
  await owner.mutation(lifecycle.updateTournamentVisibility, {
    ...event,
    visibility: "private",
  });
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    inviteOnly: true,
    automaticWaitlist: true,
    registrationFields: {
      expected: null,
      next: { publisher: "required", eligibility: "required" },
    },
  });
  const { tournament, phases } = await owner.query(
    lifecycle.getTournamentSetup,
    event,
  );
  assert.equal(tournament.format, "registration only");
  assert.equal(tournament.visibility, "private");
  assert.equal(tournament.inviteOnly, true);
  assert.equal(tournament.automaticWaitlist, true);
  assert(
    !tournament.entryFeeCents && !tournament.conventionId && !phases.length,
  );
  return {
    event,
    organizationId,
    publicCode: tournament.publicCode,
  };
}

// Use the UI for sends and submissions. Probe the public mutation directly
// when the page correctly offers no action, including a stale form retry.
async function invitations(open, env, owner, event, roster) {
  await button(roster, "Invite by email").click();
  const dialog = roster.getByRole("dialog");
  const row = (name) =>
    dialog.getByText(email(name), { exact: true }).locator("..");
  const current = async (name) => {
    const result = await owner.query(api.personalInvitations.list, {
      ...event,
      paginationOpts: { cursor: null, numItems: 10 },
    });
    return result.page.find((r) => r.email === email(name));
  };
  async function checkPending(name) {
    await expect(row(name)).toContainText("Invitation pending");
    await expect(row(name)).not.toContainText("Accepted ");
    const item = await current(name);
    assert.equal(item.acceptedAt, undefined);
    return item;
  }
  const capture = async (name, previous) => {
    // The previous version can still say "Test capture only" during resend.
    await expect
      .poll(async () => {
        const item = await current(name);
        return (
          item?.version > previous &&
          item.status === "pending" &&
          item.delivery === "captured"
        );
      })
      .toBe(true);
    await expect(row(name)).toContainText("Test capture only");
    const item = await checkPending(name);
    assert.equal(item.delivery, "captured");
    assert.equal(item.listName, "Local finalists");
    assert.equal(item.inviteeName, "Private alias");
    return env.capture({ id: item._id, version: item.version });
  };
  async function send(name, draft = false) {
    const previous = (await current(name))?.version ?? 0;
    await dialog.getByLabel("Player email").fill(email(name));
    await dialog
      .getByLabel("List name", { exact: true })
      .fill("Local finalists");
    await dialog
      .getByLabel("Player name (optional, private)")
      .fill("Private alias");
    if (draft) {
      await button(dialog, "Save to list without sending").click();
      await expect(button(row(name), "Send invitation")).toBeVisible();
      assert.equal((await current(name)).status, "draft");
      await button(row(name), "Send invitation").click();
    } else await button(dialog.locator("form"), "Send invitation").click();
    return capture(name, previous);
  }
  const visit = (name, reference) => open(name, "/invitation#" + reference);
  const submit = (name, reference) =>
    env.actor(name).mutation(registrations.registerSelf, {
      ...event,
      personalInvitation: reference,
      answers: answers(name),
    });
  async function refused(page, name, reference) {
    await expect(
      page.getByText(/This invitation is unavailable/),
    ).toBeVisible();
    await expect(accept(page)).toHaveCount(0);
    await expect(page.getByText("Private roster")).toHaveCount(0);
    const client = env.actor(name);
    assert.equal(
      await client.mutation(lifecycle.openPersonalInvitation, { reference }),
      null,
    );
    await assert.rejects(submit(name, reference), /invitation is unavailable/);
    assert.equal(
      await client.query(registrations.getMyRegistration, event),
      null,
    );
    await page.close();
  }
  async function enter(name, reference, number) {
    const page = await visit(name, reference);
    await expect(accept(page)).toBeVisible();
    assert.equal(new URL(page.url()).hash.length, 0);
    await checkPending(name);
    const player = env.actor(name);
    const read = () => player.query(registrations.getMyRegistration, event);
    assert.equal(await read(), null);
    if (name === "Alpha") {
      await accept(page).click();
      await expect(page.getByText("Enter the publisher ID.")).toBeVisible();
      await checkPending(name);
      assert.equal(await read(), null);
    }
    await page
      .getByLabel(/Publisher ID \(required\)/)
      .fill(answers(name).publisherId);
    await page.getByLabel(/I meet this event/).check();
    await accept(page).click();
    await expect(number ? ticket(page, number) : confirmed(page)).toBeVisible();
    await expect(row(name)).toContainText("Accepted ");
    await expect(row(name)).toContainText("Test capture only");
    const { acceptedAt } = await current(name);
    assert(acceptedAt > 0);
    const entry = await read();
    assert.equal(entry.entryStatus, number ? "waitlisted" : "confirmed");
    assert.equal(entry.waitlistTicket, number);
    const key = { registrationId: entry._id };
    const mine = () => player.query(registrationFields.mine, key);
    const shared = (viewer) => viewer.query(registrationFields.shared, key);
    const filing = await mine();
    assert.deepEqual(filing.answers, answers(name));
    assert.equal(filing.shared, false);
    assert.equal(await shared(owner), null);
    await expect(details(page)).toContainText("Private");
    async function replay() {
      await assert.rejects(submit(name, reference), /Registration changed/);
      assert.equal((await current(name)).acceptedAt, acceptedAt);
    }
    return { page, read, mine, shared, replay, key };
  }

  const original = await send("Alpha", true);
  for (const name of ["Other", "Unverified"])
    await refused(await visit(name, original), name, original);
  const preview = await visit("Alpha", original);
  await expect(accept(preview)).toBeVisible();
  const previous = (await current("Alpha")).version;
  await button(row("Alpha"), "Resend invitation").click();
  await refused(preview, "Alpha", original);
  const replacement = await capture("Alpha", previous);
  assert(original !== replacement);

  const withdrawn = await send("Bravo");
  const pending = await visit("Bravo", withdrawn);
  await expect(accept(pending)).toBeVisible();
  await button(row("Bravo"), "Revoke invitation").click();
  await refused(pending, "Bravo", withdrawn);
  await expect(row("Bravo")).toContainText("revoked");
  const fresh = await send("Bravo");
  await refused(await visit("Bravo", withdrawn), "Bravo", withdrawn);
  assert(fresh !== withdrawn);
  assert.deepEqual(await env.counts(), { answers: 0, entries: 0, orders: 0 });
  console.log("Capture, account checks, rotation and revocation passed");

  const first = await enter("Alpha", replacement);
  await first.replay();
  await expect(confirmed(first.page)).toBeVisible();
  const second = await enter("Bravo", fresh);
  await button(row("Bravo"), "Revoke invitation").click();
  await expect(row("Bravo")).toContainText("revoked");
  await expect(confirmed(second.page)).toBeVisible();
  assert.equal((await second.read()).entryStatus, "confirmed");

  // Send in reverse order to distinguish invitation order from ticket order.
  const later = await send("Delta");
  const waiting = await enter("Charlie", await send("Charlie"), 1);
  const last = await enter("Delta", later, 2);
  const unused = await send("Echo");
  const openPreview = await visit("Echo", unused);
  await expect(accept(openPreview)).toBeVisible();
  async function checkExpired() {
    await refused(openPreview, "Echo", unused);
    const invitation = await current("Echo");
    assert.equal(invitation.status, "expired");
    assert.equal(invitation.acceptedAt, undefined);
  }
  await roster.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  assert.deepEqual(await env.counts(), { answers: 4, entries: 4, orders: 0 });
  console.log("Two seats and two accepted waitlist tickets");
  return { first, second, waiting, last, checkExpired };
}

async function download(page, expected) {
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    button(page, "Download confirmed roster (CSV)").click(),
  ]);
  try {
    assert.match(
      file.suggestedFilename(),
      /^confirmed-roster-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z\.csv$/,
    );
    // Compare every byte, including header, quoting and line endings.
    assert(
      (await readFile(await file.path())).equals(Buffer.from(expected)),
      "Unexpected CSV",
    );
  } finally {
    await file.delete();
  }
}

async function review(page) {
  await button(page, "Manage Charlie").click();
  await page
    .getByRole("menuitem", { name: /View shared registration details/ })
    .click();
  return page.getByRole("dialog", { name: "Registration details for Charlie" });
}

async function rehearse(open, env) {
  const owner = env.actor("Owner");
  const { event, organizationId, publicCode } = await setup(owner, env.approve);
  const base = "/admin/tournaments/" + publicCode;
  const path = base + "/registrations";
  const controls = await open("Owner", path);
  await confirm(controls, "Publish");
  await expect(button(controls, "Close registration")).toBeVisible();
  assert.equal(
    await env
      .actor("Other")
      .query(lifecycle.getPublicTournament, { publicCode }),
    null,
  );
  const roster = await open("Owner", path);
  const { first, second, waiting, last, checkExpired } = await invitations(
    open,
    env,
    owner,
    event,
    roster,
  );
  await download(controls, 'Row,Display name\r\n1,"Alpha"\r\n2,"Bravo"\r\n');
  const summary = await review(roster);
  await expect(summary).toContainText("No shared details available");
  await details(waiting.page).click();
  await expect(
    waiting.page.getByText("Publisher ID · SYN-Charlie"),
  ).toBeVisible();
  await button(waiting.page, "Share with organization owners").click();
  await expect(summary).toContainText("SYN-Charlie");
  await expect(summary).toContainText("Eligibility confirmed");
  await button(waiting.page, "Stop sharing").click();
  await expect(summary).toContainText("No shared details available");
  assert.equal(await waiting.shared(owner), null);
  await button(waiting.page, "Share with organization owners").click();
  await expect(summary).toContainText("SYN-Charlie");
  const filing = await waiting.mine();
  assert(filing.shared);
  assert.equal(
    await env.actor("Delta").query(registrationFields.mine, waiting.key),
    null,
  );
  assert.equal(await waiting.shared(env.actor("Delta")), null);

  const reviewer = env.actor("Reviewer");
  await reviewer.mutation(api.organizations.createOrganizerOrganization, {
    name: "Sibling Club",
  });
  const userId = (await reviewer.query(api.users.me, {}))._id;
  const membership = (active) =>
    env.membership({ organizationId, userId, active });
  await membership(true);
  const other = await open("Reviewer", path);
  const otherSummary = await review(other);
  await expect(otherSummary).toContainText("SYN-Charlie");
  assert.deepEqual(await waiting.shared(reviewer), filing.answers);
  await membership(false);
  await expect(other.getByText("Tournament not found")).toBeVisible();
  await expect(other.getByRole("dialog")).toHaveCount(0);
  await expect(other.locator("body")).not.toContainText("SYN-Charlie");
  assert.equal(await waiting.shared(reviewer), null);
  for (const denied of [reviewer, env.actor("Delta")])
    await assert.rejects(
      denied.mutation(registrations.exportRoster, event),
      /Unauthorized/,
    );
  await expect(summary).toContainText("SYN-Charlie");
  await other.close();
  await roster.keyboard.press("Escape");
  await expect(summary).toBeHidden();
  console.log("Owner consent and live membership revocation passed");

  await button(first.page, "Cancel registration").click();
  await expect(confirmed(waiting.page)).toBeVisible();
  await expect(ticket(last.page, 2)).toBeVisible();
  assert.equal((await first.read()).entryStatus, "cancelled");
  await first.replay();
  assert.equal((await first.read()).entryStatus, "cancelled");
  assert.equal(await first.mine(), null);
  assert.equal((await waiting.read()).entryStatus, "confirmed");
  assert.equal((await last.read()).entryStatus, "waitlisted");
  assert.deepEqual(await waiting.mine(), filing);
  assert.deepEqual(await waiting.shared(owner), filing.answers);
  await expect(await review(roster)).toContainText("SYN-Charlie");
  await expect(details(waiting.page)).toContainText(
    "Shared with organization owners",
  );
  const finalCsv = 'Row,Display name\r\n1,"Bravo"\r\n2,"Charlie"\r\n';
  await download(controls, finalCsv);
  await confirm(controls, "Close registration");
  await expect(
    controls.getByText(/Resolve all pending and waitlisted/),
  ).toBeVisible();
  await button(controls.getByRole("alertdialog"), "Cancel").click();
  await button(last.page, "Withdraw registration").click();
  await expect(ticket(last.page, 2)).toHaveCount(0);
  assert.equal((await last.read()).entryStatus, "cancelled");
  assert.equal(await last.mine(), null);
  assert.deepEqual(await env.counts(), { answers: 2, entries: 4, orders: 0 });
  console.log("FIFO promotion, stale replay and blocked closure passed");

  await confirm(controls, "Close registration");
  await expect(
    controls.getByText(/Registration is closed. The confirmed roster/),
  ).toBeVisible();
  for (const seat of [second, waiting]) {
    await expect(seat.page.getByText("Your place is confirmed.")).toBeVisible();
    await expect(details(seat.page)).toHaveCount(0);
    assert.equal(await seat.mine(), null);
  }
  await expect(roster.locator("body")).not.toContainText("SYN-Charlie");
  assert.equal(await waiting.shared(owner), null);
  await checkExpired();
  await expect.poll(env.counts).toEqual({ answers: 0, entries: 4, orders: 0 });
  await download(controls, finalCsv);
  console.log("Closure, answer deletion and three CSV comparisons passed");
}

try {
  await local((env) => browse(env, (open) => rehearse(open, env)), {
    roster: true,
  });
} catch (error) {
  // Navigation errors and Playwright diagnostics can contain private links.
  const line = error.stack?.match(/roster\.mjs:\d+:\d+/)?.[0];
  const reason =
    error instanceof AggregateError
      ? "uncaught browser error"
      : error instanceof assert.AssertionError
        ? "assertion failed"
        : error.name === "TimeoutError"
          ? "timeout"
          : "check failed";
  console.error("Roster rehearsal", reason, line ?? "in the local harness");
  process.exitCode = 1;
}
