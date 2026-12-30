import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { createConvexTest } from "./specHelpers.runtime";
import {
  reviewReinstatement,
  organizerIdentity,
  organizerDrop,
  playerIdentity,
  rawSeed,
  seedOrganizer,
} from "./specHelpers";

const invites = api.personalInvitations;
const { lifecycle, registrations, rounds, entrantImport } = api.tournaments;
const workers = internal.tournaments.registrations;
const checkout = internal.payments.checkout;
const paginationOpts = { cursor: null, numItems: 10 };
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("INVITATION_MAIL_MODE", "capture");
  vi.stubEnv("WEB_APP_ORIGIN", "https://app.example.test");
  vi.stubGlobal(
    "fetch",
    vi.fn().mockRejectedValue(new Error("Offline tests only")),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});
async function fixture(
  options: {
    inviteOnly?: boolean;
    registrationRequiresApproval?: boolean;
    automaticWaitlist?: boolean;
    qualifier?: boolean;
  } = {},
) {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const owner = t.withIdentity(organizerIdentity);
  const tournamentId = await owner.mutation(
    lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name: "Invitational",
      playerCapacity: 2,
      startDate: Date.now() + 14 * 86400000,
      format: "standard",
      phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 3 }],
    },
  );
  const event = { tournamentId };
  const { qualifier, ...settings } = options;
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    automaticWaitlist: true,
    ...settings,
    registrationFields: qualifier
      ? {
          expected: null,
          next: { publisher: "required", eligibility: "required" },
        }
      : undefined,
  });
  await owner.mutation(lifecycle.publishTournament, event);
  const player = (n: number) =>
    t.withIdentity({ ...playerIdentity(n), emailVerified: true });
  const entry = (n: number) =>
    player(n).query(registrations.getMyRegistration, event);
  const revision = async (n: number) => ({
    expectedRevision: (await entry(n))?.admissionRevision,
  });
  const register = async (
    n: number,
    personalInvitation?: string,
    answers?: { publisherId: string; eligible: boolean },
  ) =>
    player(n).mutation(registrations.registerSelf, {
      ...event,
      personalInvitation,
      answers,
      ...(await revision(n)),
    });
  const cancel = async (n: number) =>
    player(n).mutation(registrations.cancelMyRegistration, {
      ...event,
      ...(await revision(n)),
    });
  const send = async (n: number) => {
    const { email } = playerIdentity(n);
    await owner.mutation(invites.send, {
      ...event,
      email,
      listName: "Finalists",
    });
    return (await t.run((ctx) =>
      ctx.db
        .query("personalInvitations")
        .withIndex("by_ownerId_and_email", (q) =>
          q.eq("ownerId", tournamentId).eq("email", email),
        )
        .unique(),
    ))!;
  };
  const advance = () => t.mutation(workers.advanceWaitlist, event);
  const tournament = () =>
    t.run((ctx) => ctx.db.get("tournaments", tournamentId));
  const fee = () =>
    rawSeed(t, "Exercise local fee orders without a connected account", (ctx) =>
      ctx.db.patch("tournaments", tournamentId, { entryFeeCents: 1500 }),
    );
  const order = (n: number) =>
    player(n).query(api.payments.queries.getMyEntryOrder, {
      ...event,
      now: Date.now(),
    });
  return {
    t,
    event,
    owner,
    player,
    entry,
    register,
    cancel,
    send,
    advance,
    tournament,
    fee,
    order,
    revision,
  };
}

test("private lists: drafts and opens confer nothing, explicit acceptance survives resend and revoke", async () => {
  const { t, event, owner, player, entry, register, send, tournament } =
    await fixture({ inviteOnly: true });
  const list = { ...event, listName: "Finalists", paginationOpts };
  const address = playerIdentity(1).email;
  await owner.mutation(invites.send, {
    ...event,
    email: address,
    listName: " Finalists ",
    inviteeName: "River",
    draft: true,
  });
  const [draft] = (await owner.query(invites.list, list)).page;
  expect(draft).toMatchObject({ status: "draft", inviteeName: "River" });
  expect(await t.run((ctx) => ctx.db.query("deliveries").take(1))).toHaveLength(
    0,
  );
  await expect(player(1).query(invites.list, list)).rejects.toThrow();
  await expect(register(1)).rejects.toThrow("personal invitation");
  const inviteCode = await owner.mutation(
    api.tournaments.invites.regenerateInviteLink,
    event,
  );
  await expect(
    player(1).mutation(registrations.registerSelf, { ...event, inviteCode }),
  ).rejects.toThrow("personal invitation");
  const issue = { id: draft._id, version: draft.version };
  await owner.mutation(invites.sendDraft, issue);
  await expect(owner.mutation(invites.sendDraft, issue)).rejects.toThrow(
    "changed",
  );
  const invitation = (await t.run((ctx) =>
    ctx.db.get("personalInvitations", draft._id),
  ))!;
  const { reference } = invitation;
  await expect(
    t.withIdentity(playerIdentity(1)).mutation(registrations.registerSelf, {
      ...event,
      personalInvitation: reference,
    }),
  ).rejects.toThrow("unavailable");
  const preview = await player(1).mutation(lifecycle.openPersonalInvitation, {
    reference,
  });
  expect(JSON.stringify(preview)).not.toContain(address);
  expect(JSON.stringify(preview)).not.toContain("Finalists");
  expect(await entry(1)).toBeNull();
  expect(
    (await owner.query(invites.list, list)).page[0].acceptedAt,
  ).toBeUndefined();
  vi.setSystemTime(Date.now() + 1000);
  const results = await Promise.allSettled(
    [1, 2].map(() =>
      player(1).mutation(registrations.registerSelf, {
        ...event,
        personalInvitation: reference,
      }),
    ),
  );
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect((await tournament())?.confirmedRegistrationCount).toBe(1);
  const revision = { id: draft._id, version: invitation.version };
  await owner.mutation(invites.resend, revision);
  await owner.mutation(invites.revoke, {
    ...revision,
    version: revision.version + 1,
  });
  expect((await owner.query(invites.list, list)).page[0]).toMatchObject({
    acceptedAt: Date.now(),
    status: "revoked",
  });
  expect((await entry(1))?.entryStatus).toBe("confirmed");
  expect(await t.run((ctx) => ctx.db.query("deliveries").take(5))).toHaveLength(
    2,
  );
  await expect(send(2)).resolves.toHaveProperty("reference");
});

test("competing accepted invitations serialize the last seat, withdrawal and re-entry go to the tail", async () => {
  const {
    owner,
    event,
    entry,
    register,
    cancel,
    revision,
    player,
    send,
    advance,
    tournament,
  } = await fixture({ inviteOnly: true });
  const links = await Promise.all([1, 2, 3, 4].map(send));
  await register(1, links[0].reference);
  await Promise.all([
    register(2, links[1].reference),
    register(3, links[2].reference),
  ]);
  const loser = (await entry(2))?.waitlistTicket ? 2 : 3;
  const winner = loser === 2 ? 3 : 2;
  expect((await entry(winner))?.entryStatus).toBe("confirmed");
  expect(await entry(loser)).toMatchObject({
    entryStatus: "waitlisted",
    waitlistTicket: 1,
  });
  expect((await tournament())?.confirmedRegistrationCount).toBe(2);
  await register(4, links[3].reference);
  const stale = await revision(loser);
  await cancel(loser);
  await expect(
    player(loser).mutation(registrations.registerSelf, {
      ...event,
      personalInvitation: links[loser - 1].reference,
    }),
  ).rejects.toThrow("changed");
  await expect(register(loser)).rejects.toThrow("personal invitation");
  await register(loser, links[loser - 1].reference);
  await expect(
    player(loser).mutation(registrations.cancelMyRegistration, {
      ...event,
      ...stale,
    }),
  ).rejects.toThrow("changed");
  expect((await entry(loser))?.waitlistTicket).toBe(3);
  await owner.mutation(invites.revoke, { id: links[3]._id, version: 1 });
  await cancel(1);
  await register(1, links[0].reference);
  expect((await entry(1))?.waitlistTicket).toBe(4);
  await Promise.all([advance(), advance()]);
  expect((await entry(4))?.entryStatus).toBe("confirmed");
  expect((await entry(loser))?.entryStatus).toBe("waitlisted");
  expect((await tournament())?.confirmedRegistrationCount).toBe(2);
  const csv = "name,email\n," + playerIdentity(loser).email;
  expect(
    (await owner.query(entrantImport.preview, { ...event, csv })).rows[0]
      .status,
  ).toBe("duplicate");
});

test("full approval mode keeps review, ordered promotion follows decision order and capacity growth", async () => {
  const { t, owner, event, entry, register, revision } = await fixture({
    registrationRequiresApproval: true,
  });
  const review = async (n: number) => ({
    registrationId: (await entry(n))!._id,
    ...(await revision(n)),
  });
  for (const n of [1, 2]) {
    await register(n);
    await owner.mutation(registrations.approveRegistration, await review(n));
  }
  for (const n of [3, 4, 5]) await register(n);
  for (const n of [4, 3])
    await owner.mutation(registrations.waitlistRegistration, await review(n));
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    playerCapacity: 3,
  });
  await expect(
    owner.mutation(registrations.approveRegistration, await review(3)),
  ).rejects.toThrow("priority");
  await vi.advanceTimersByTimeAsync(1);
  await t.finishInProgressScheduledFunctions();
  expect((await entry(4))?.entryStatus).toBe("confirmed");
  expect((await entry(5))?.awaitingReview).toBe(true);
  await owner.mutation(registrations.rejectRegistration, await review(2));
  await vi.advanceTimersByTimeAsync(2);
  await t.finishInProgressScheduledFunctions();
  expect((await entry(3))?.entryStatus).toBe("confirmed");
});

test("registration close expires waiting tickets even across an immediate rewind", async () => {
  const { owner, event, entry, register, advance, cancel } = await fixture();
  for (const n of [1, 2, 3]) await register(n);
  await owner.mutation(rounds.startTournament, event);
  await owner.mutation(rounds.rewindLatestRound, event);
  await cancel(1);
  await advance();
  expect((await entry(3))?.entryStatus).toBe("cancelled");
});

test("unpaid offers pace the queue without seats, expire with or without checkout and never revive on retries", async () => {
  const {
    t,
    event,
    player,
    entry,
    register,
    advance,
    fee,
    order,
    tournament,
    revision,
  } = await fixture();
  await fee();
  await expect(
    player(1).mutation(checkout.beginEntryCheckout, event),
  ).rejects.toThrow("Register first");
  for (const n of [1, 2, 3, 4]) await register(n);
  expect(await tournament()).toMatchObject({
    openOffers: 2,
    confirmedRegistrationCount: 0,
  });
  expect(await order(3)).toBeNull();
  const first = (await order(1))!;
  const begin = await player(1).mutation(checkout.beginEntryCheckout, {
    ...event,
    ...(await revision(1)),
  });
  if (begin.kind !== "checkout") throw new Error("No checkout");
  await t.mutation(checkout.attachCheckoutSession, {
    orderId: first.orderId,
    checkoutAttempt: begin.checkoutAttempt,
    stripeCheckoutSessionId: "local-session",
  });
  const expired = {
    stripeEventId: "local-expiry",
    sessionId: "local-session",
    orderId: first.orderId,
  };
  await t.mutation(internal.payments.webhooks.handleCheckoutExpired, expired);
  await t.mutation(internal.payments.webhooks.handleCheckoutExpired, expired);
  await vi.advanceTimersByTimeAsync(1);
  await t.finishInProgressScheduledFunctions();
  expect((await entry(1))?.entryStatus).toBe("cancelled");
  expect(await order(3)).toMatchObject({ status: "requires_payment" });
  expect(await order(4)).toBeNull();
  const second = (await order(2))!;
  vi.setSystemTime(second.offerExpiresAt!);
  await expect(
    player(2).mutation(checkout.beginEntryCheckout, {
      ...event,
      ...(await revision(2)),
    }),
  ).rejects.toThrow("offer");
  await t.mutation(workers.expireOffer, { orderId: second.orderId });
  await advance();
  expect((await order(4))?.status).toBe("requires_payment");
  await register(2);
  await t.mutation(workers.expireOffer, { orderId: second.orderId });
  expect((await entry(2))?.entryStatus).toBe("waitlisted");
  expect(await tournament()).toMatchObject({
    openOffers: 2,
    confirmedRegistrationCount: 0,
  });
});

test("paid invite-only admission enforces verified access even through direct checkout, then honors an existing order", async () => {
  const { t, event, owner, player, send, fee, order, revision } = await fixture(
    { inviteOnly: true, automaticWaitlist: false },
  );
  await fee();
  const link = await send(1);
  const begin = checkout.beginEntryCheckout;
  await expect(player(1).mutation(begin, event)).rejects.toThrow(
    "personal invitation",
  );
  await expect(
    player(2).mutation(begin, { ...event, personalInvitation: link.reference }),
  ).rejects.toThrow("unavailable");
  expect(await order(1)).toBeNull();
  vi.setSystemTime(Date.now() + 1000);
  const attempt = await player(1).mutation(begin, {
    ...event,
    personalInvitation: link.reference,
  });
  expect(attempt.kind).toBe("checkout");
  expect(
    (await t.run((ctx) => ctx.db.get("personalInvitations", link._id)))
      ?.acceptedAt,
  ).toBe(Date.now());
  await owner.mutation(invites.revoke, { id: link._id, version: link.version });
  await expect(
    player(1).mutation(begin, { ...event, ...(await revision(1)) }),
  ).resolves.toMatchObject({ kind: "checkout" });
  expect((await order(1))?.offerExpiresAt).toBeUndefined();
});

test("an enrolled Guest claims an existing seat without accepting or paying", async () => {
  const { t, event, owner, player, send, fee, entry, order } = await fixture({
    inviteOnly: true,
  });
  await fee();
  const link = await send(1);
  const csv = "name,email\n," + link.email;
  const { token } = await owner.query(entrantImport.preview, { ...event, csv });
  await owner.mutation(entrantImport.confirm, { ...event, csv, token });
  const page = await player(1).mutation(lifecycle.openPersonalInvitation, {
    reference: link.reference,
  });
  expect(page?.event.joinAccess.canClaim).toBe(true);
  await player(1).mutation(registrations.registerSelf, {
    ...event,
    personalInvitation: link.reference,
    claimOnly: true,
  });
  expect(await entry(1)).toMatchObject({
    entryStatus: "confirmed",
    entryFeeExempt: true,
  });
  expect(await order(1)).toBeNull();
  expect(
    (await t.run((ctx) => ctx.db.get("personalInvitations", link._id)))
      ?.acceptedAt,
  ).toBeUndefined();
});

test("promotion checks badge eligibility again and skips ineligible tickets", async () => {
  const {
    t,
    event,
    owner,
    player,
    register,
    cancel,
    advance,
    entry,
    tournament,
  } = await fixture();
  for (const n of [1, 2, 3, 4]) await register(n);
  const conventionId = await owner.mutation(
    api.conventions.lifecycle.createConvention,
    {
      organizationId: (await tournament())!.organizationId,
      name: "Badge",
      startDate: Date.now(),
      endDate: Date.now() + 86400000,
      playerCapacity: 20,
    },
  );
  await owner.mutation(api.conventions.lifecycle.publishConvention, {
    conventionId,
  });
  const [pass] = await owner.query(
    api.conventions.ticketTypes.listTicketTypesForOrganizer,
    { conventionId, now: Date.now() },
  );
  await player(4).mutation(
    api.conventions.registrations.registerSelfForConvention,
    { conventionId, ticketTypeId: pass._id },
  );
  await rawSeed(
    t,
    "Change the parent badge gate after both players joined the queue",
    async (ctx) => {
      await ctx.db.patch("conventions", conventionId, {
        badgeRequiredForChildEvents: true,
      });
      await ctx.db.patch("tournaments", event.tournamentId, { conventionId });
    },
  );
  await cancel(1);
  await expect(
    owner.mutation(registrations.addGuest, { ...event, displayName: "Bypass" }),
  ).rejects.toThrow("waiting");
  await advance();
  await advance();
  expect((await entry(3))?.entryStatus).toBe("cancelled");
  expect((await entry(4))?.entryStatus).toBe("confirmed");
});

test("a delayed start sweep closes only the old generation of offers", async () => {
  const { t, event, owner, register, fee, order, entry, player, revision } =
    await fixture();
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    playerCapacity: 4,
  });
  await fee();
  for (const displayName of ["River", "Lake"])
    await owner.mutation(registrations.addGuest, { ...event, displayName });
  await register(1);
  expect((await order(1))?.offerRetired).toBeUndefined();
  await owner.mutation(rounds.startTournament, event);
  await owner.mutation(rounds.rewindLatestRound, event);
  expect((await order(1))?.offerExpiresAt).toBeGreaterThan(Date.now());
  expect((await order(1))?.offerRetired).toBe(true);
  await expect(
    player(1).mutation(checkout.beginEntryCheckout, {
      ...event,
      ...(await revision(1)),
    }),
  ).rejects.toThrow("offer");
  await register(2);
  await t.mutation(internal.payments.refunds.closeOpenOrdersSweep, {
    ...event,
    offerGeneration: 0,
  });
  expect((await entry(1))?.entryStatus).toBe("cancelled");
  expect((await order(2))?.status).toBe("requires_payment");
});

test("approval-mode payment offers lapse too, and a stale waitlist decision cannot close a new offer", async () => {
  const {
    owner,
    t,
    event,
    register,
    entry,
    order,
    revision,
    player,
    fee,
    advance,
  } = await fixture({ registrationRequiresApproval: true });
  await fee();
  const review = async (n: number) => ({
    registrationId: (await entry(n))!._id,
    ...(await revision(n)),
  });
  for (const n of [1, 2, 3]) await register(n);
  for (const n of [1, 2])
    await owner.mutation(registrations.approveRegistration, await review(n));
  const stale = await review(3);
  await owner.mutation(registrations.waitlistRegistration, stale);
  expect(await order(3)).toBeNull();
  const first = (await order(1))!;
  expect(first.purpose).toBe("post_approval");
  const begin = await player(1).mutation(checkout.beginEntryCheckout, {
    ...event,
    ...(await revision(1)),
  });
  if (begin.kind !== "checkout") throw new Error("No checkout");
  await t.mutation(checkout.attachCheckoutSession, {
    orderId: first.orderId,
    checkoutAttempt: begin.checkoutAttempt,
    stripeCheckoutSessionId: "local-approval",
  });
  await t.mutation(internal.payments.webhooks.handleCheckoutExpired, {
    stripeEventId: "offline-expiry",
    sessionId: "local-approval",
    orderId: first.orderId,
  });
  vi.setSystemTime(Date.now() + 1000);
  await advance();
  await expect(
    owner.mutation(registrations.waitlistRegistration, stale),
  ).rejects.toThrow("changed");
  expect((await entry(1))?.entryStatus).toBe("cancelled");
  expect(await order(3)).toMatchObject({
    status: "requires_payment",
    offerExpiresAt: Date.now() + 86400000,
  });
  await expect(
    owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      automaticWaitlist: false,
    }),
  ).rejects.toThrow("first registration");
});

const privacy = api.tournaments.registrationFields;
const filing = { publisherId: "SYN-042", eligible: true };
test.each(["private", "public"] as const)(
  "a %s invitational requires a live verified link and a complete filing",
  async (visibility) => {
    const {
      t,
      owner,
      event,
      player,
      entry,
      register,
      send,
      tournament,
      cancel,
      advance,
    } = await fixture({ inviteOnly: true, qualifier: true });
    await owner.mutation(lifecycle.updateTournamentVisibility, {
      ...event,
      visibility,
    });
    const publicCode = (await tournament())!.publicCode;
    const page = await t.query(lifecycle.getPublicTournament, { publicCode });
    if (visibility === "private") expect(page).toBeNull();
    else expect(page?.tournament.inviteOnly).toBe(true);
    const link = await send(1);
    const target = { reference: link.reference };
    for (const reader of [
      t,
      player(2),
      t.withIdentity({ ...playerIdentity(1), emailVerified: false }),
    ]) {
      expect(
        await reader.mutation(lifecycle.openPersonalInvitation, target),
      ).toBeNull();
    }
    const preview = await player(1).mutation(
      lifecycle.openPersonalInvitation,
      target,
    );
    expect(preview?.event.joinAccess).toEqual({
      invited: true,
      canClaim: false,
    });
    expect(preview?.event.registeredCount).toBe(0);
    await expect(register(1, undefined, filing)).rejects.toThrow(
      "personal invitation",
    );
    await expect(register(1, link.reference)).rejects.toThrow("publisher ID");
    await expect(
      player(1).mutation(registrations.registerSelf, {
        ...event,
        claimOnly: true,
        personalInvitation: link.reference,
        answers: filing,
      }),
    ).rejects.toThrow("claim");
    expect(
      (await t.run((ctx) => ctx.db.get("personalInvitations", link._id)))
        ?.acceptedAt,
    ).toBeUndefined();
    expect(await entry(1)).toBeNull();
    await owner.mutation(invites.revoke, {
      id: link._id,
      version: link.version,
    });
    await expect(register(1, link.reference, filing)).rejects.toThrow(
      "unavailable",
    );
    const stale = await send(2);
    for (const n of [3, 4, 5])
      await register(n, (await send(n)).reference, filing);
    const queued = (await entry(5))!;
    expect(queued.entryStatus).toBe("waitlisted");
    const id = { registrationId: queued._id };
    const mine = (await player(5).query(privacy.mine, id))!;
    expect(mine).toMatchObject({ answers: filing, shared: false });
    expect(await owner.query(privacy.shared, id)).toBeNull();
    expect(
      JSON.stringify([
        queued,
        await owner.query(invites.list, { ...event, paginationOpts }),
        await t.query(lifecycle.getPublicTournament, { publicCode }),
      ]),
    ).not.toContain(filing.publisherId);
    await player(5).mutation(privacy.decide, {
      ...id,
      answerId: mine.answerId,
      revision: mine.revision,
      decision: "delete",
    });
    vi.setSystemTime(stale.expiresAt);
    await expect(register(2, stale.reference, filing)).rejects.toThrow(
      "unavailable",
    );
    await cancel(3);
    await advance();
    expect((await entry(5))?.entryStatus).toBe("confirmed");
    expect(await player(5).query(privacy.mine, id)).toBeNull();
    expect((await tournament())?.confirmedRegistrationCount).toBe(2);
  },
);

test("approval offer expiry retires one private filing and promotes only the first eligible invitation", async () => {
  const {
    t,
    owner,
    event,
    player,
    entry,
    register,
    send,
    tournament,
    fee,
    order,
    revision,
    advance,
  } = await fixture({
    inviteOnly: true,
    qualifier: true,
    registrationRequiresApproval: true,
  });
  await fee();
  const review = async (n: number) => ({
    registrationId: (await entry(n))!._id,
    ...(await revision(n)),
  });
  const links = [];
  for (const n of [1, 2, 3, 4]) {
    const link = await send(n);
    links.push(link);
    await register(n, link.reference, filing);
    expect((await entry(n))?.awaitingReview).toBe(true);
    await owner.mutation(
      n <= 2
        ? registrations.approveRegistration
        : registrations.waitlistRegistration,
      await review(n),
    );
    vi.setSystemTime(Date.now() + 1000);
  }
  const expired = (await order(1))!;
  const old = await revision(3);
  await owner.mutation(invites.revoke, {
    id: links[2]._id,
    version: links[2].version,
  });
  vi.setSystemTime(expired.offerExpiresAt!);
  await Promise.all(
    [1, 2].map(() =>
      t.mutation(workers.expireOffer, { orderId: expired.orderId }),
    ),
  );
  await Promise.all([advance(), advance()]);
  expect(
    await player(1).query(privacy.mine, {
      registrationId: (await entry(1))!._id,
    }),
  ).toBeNull();
  expect(await order(3)).toMatchObject({
    purpose: "post_approval",
    status: "requires_payment",
  });
  expect(await order(4)).toBeNull();
  const offerId = (await order(3))!.orderId;
  const begin = checkout.beginEntryCheckout;
  await expect(player(3).mutation(begin, { ...event, ...old })).rejects.toThrow(
    "changed",
  );
  // A retry against the current offer may include an old form. It must
  // reuse the same order and leave the filing and revoked consent intact.
  const target = { registrationId: (await entry(3))!._id };
  const original = (await player(3).query(privacy.mine, target))!;
  const decision = { ...target, answerId: original.answerId };
  await player(3).mutation(privacy.decide, {
    ...decision,
    revision: original.revision,
    decision: "share",
  });
  expect(await owner.query(privacy.shared, target)).toEqual(filing);
  await player(3).mutation(privacy.decide, {
    ...decision,
    revision: original.revision + 1,
    decision: "withdraw",
  });
  const withdrawn = await player(3).query(privacy.mine, target);
  const replay = await player(3).mutation(begin, {
    ...event,
    ...(await revision(3)),
    answers: { ...filing, publisherId: "SYN-999" },
  });
  expect(replay).toMatchObject({
    kind: "checkout",
    orderId: offerId,
  });
  expect(JSON.stringify(replay)).not.toMatch(/SYN-042|SYN-999/);
  expect(await player(3).query(privacy.mine, target)).toEqual(withdrawn);
  expect(await owner.query(privacy.shared, target)).toBeNull();
  const attempt = await player(3).mutation(begin, {
    ...event,
    ...(await revision(3)),
  });
  expect(attempt.kind).toBe("checkout");
  expect(JSON.stringify(attempt)).not.toContain(filing.publisherId);
  expect(await tournament()).toMatchObject({
    openOffers: 2,
    confirmedRegistrationCount: 0,
  });
  expect(
    await t.run((ctx) => ctx.db.query("registrationAnswers").take(5)),
  ).toHaveLength(3);
  await expect(register(1, links[0].reference)).rejects.toThrow("publisher ID");
  await register(1, links[0].reference, { ...filing, publisherId: "SYN-043" });
  expect(
    await player(1).query(privacy.mine, {
      registrationId: (await entry(1))!._id,
    }),
  ).toMatchObject({ answers: { publisherId: "SYN-043" }, shared: false });
  expect((await entry(1))?.awaitingReview).toBe(true);
  expect(await t.run((ctx) => ctx.db.query("deliveries").take(5))).toHaveLength(
    4,
  );
});

test("a copy preserves admission and qualifier policies without invitations, filings or tickets", async () => {
  const { t, owner, event, send, register } = await fixture({
    inviteOnly: true,
    qualifier: true,
  });
  for (const n of [1, 2, 3])
    await register(n, (await send(n)).reference, filing);
  const { revision } = await owner.query(
    lifecycle.previewTournamentCopy,
    event,
  );
  const copy = await owner.mutation(lifecycle.cloneTournament, {
    ...event,
    revision,
    date: "2027-03-08",
    decklistDeadline: null,
    refundDeadline: null,
  });
  const draft = await t.run((ctx) =>
    ctx.db.get("tournaments", copy.tournamentId),
  );
  expect(draft).toMatchObject({
    inviteOnly: true,
    automaticWaitlist: true,
    registrationFields: { publisher: "required", eligibility: "required" },
    confirmedRegistrationCount: 0,
  });
  expect(draft?.lastTicket).toBeUndefined();
  expect(
    (
      await owner.query(invites.list, {
        tournamentId: copy.tournamentId,
        paginationOpts,
      })
    ).page,
  ).toEqual([]);
  expect(
    await t.run((ctx) =>
      ctx.db
        .query("registrationAnswers")
        .withIndex("by_tournamentId", (q) =>
          q.eq("tournamentId", copy.tournamentId),
        )
        .first(),
    ),
  ).toBeNull();
});

test.each(["live", "at capacity", "expired"])(
  "organizer approval converts only an existing live offer when a badge starts covering it (%s)",
  async (scenario) => {
    const {
      t,
      owner,
      player,
      event,
      entry,
      fee,
      register,
      order,
      revision,
      tournament,
    } = await fixture();
    const conventionId = await owner.mutation(
      api.conventions.lifecycle.createConvention,
      {
        organizationId: (await tournament())!.organizationId,
        name: "Comp",
        startDate: Date.now(),
        endDate: Date.now() + 16 * 86400000,
        playerCapacity: 20,
      },
    );
    await owner.mutation(api.conventions.lifecycle.publishConvention, {
      conventionId,
    });
    const [pass] = await owner.query(
      api.conventions.ticketTypes.listTicketTypesForOrganizer,
      { conventionId, now: Date.now() },
    );
    await player(1).mutation(
      api.conventions.registrations.registerSelfForConvention,
      { conventionId, ticketTypeId: pass._id },
    );
    await rawSeed(
      t,
      "Link the paid fixture to the convention before issuing a local offer",
      (ctx) =>
        ctx.db.patch("tournaments", event.tournamentId, { conventionId }),
    );
    await fee();
    await register(1);
    const sessionId = "offline-comp";
    const begin = await player(1).mutation(checkout.beginEntryCheckout, {
      ...event,
      ...(await revision(1)),
    });
    if (begin.kind !== "checkout") throw new Error("Missing checkout");
    await t.mutation(checkout.attachCheckoutSession, {
      orderId: begin.orderId,
      checkoutAttempt: begin.checkoutAttempt,
      stripeCheckoutSessionId: sessionId,
    });
    await owner.mutation(api.conventions.ticketTypes.updateTicketType, {
      ticketTypeId: pass._id,
      name: "Admission",
      priceCents: 0,
      includedTournamentIds: [event.tournamentId],
    });
    const full = scenario === "at capacity";
    if (full) {
      await register(2);
      await register(3);
      expect((await entry(3))?.waitlistTicket).toBe(1);
      const target = (await entry(1))!._id;
      const list = await owner.query(registrations.listRegistrationPage, {
        ...event,
        paginationOpts,
      });
      expect(
        list.page.find((r) => r.registration._id === target)?.approveEffect,
      ).toBe("pending");
    }
    if (scenario === "expired") {
      vi.setSystemTime((await order(1))!.offerExpiresAt!);
      await expect(
        owner.mutation(registrations.approveRegistration, {
          registrationId: (await entry(1))!._id,
          ...(await revision(1)),
        }),
      ).rejects.toThrow("offer expired");
      await expect(register(1)).rejects.toThrow("offer expired");
      await t.mutation(workers.expireOffer, { orderId: begin.orderId });
      expect(await tournament()).toMatchObject({
        confirmedRegistrationCount: 0,
        openOffers: 0,
      });
      return;
    }
    await owner.mutation(registrations.approveRegistration, {
      registrationId: (await entry(1))!._id,
      ...(await revision(1)),
    });
    expect(await tournament()).toMatchObject({
      confirmedRegistrationCount: 1,
      openOffers: full ? 1 : 0,
    });
    expect(
      (await t.run((ctx) => ctx.db.get("paymentOrders", begin.orderId)))
        ?.status,
    ).toBe("canceled");
    expect(await order(1)).toBeNull();
    if (!full) await register(2);
    else {
      await t.mutation(workers.advanceWaitlist, event);
      expect((await entry(3))?.waitlistTicket).toBe(1);
      expect(await order(3)).toBeNull();
    }
    expect((await order(2))?.status).toBe("requires_payment");
    await t.mutation(internal.payments.webhooks.handleCheckoutCompleted, {
      orderId: begin.orderId,
      sessionId,
      stripeEventId: "evt_comp",
      stripePaymentIntentId: "pi_comp",
      stripeChargeId: "ch_comp",
    });
    expect(await tournament()).toMatchObject({
      confirmedRegistrationCount: 1,
      openOffers: 1,
    });
    expect((await entry(1))?.entryStatus).toBe("confirmed");
    expect(
      await t.run((ctx) => ctx.db.query("paymentRefunds").unique()),
    ).toMatchObject({ orderId: begin.orderId, reason: "seat_unavailable" });
  },
);

test.each([false, true])(
  "an optional invitation still tracks re-entry after cancellation, paid %s",
  async (paid) => {
    const { t, player, event, fee, register, cancel, send, entry } =
      await fixture({ automaticWaitlist: false });
    if (paid) await fee();
    const enter = async (personalInvitation?: string) =>
      paid
        ? player(1).mutation(checkout.beginEntryCheckout, {
            ...event,
            personalInvitation,
          })
        : register(1, personalInvitation);
    await enter();
    await cancel(1);
    const link = await send(1);
    expect(
      await player(1).query(invites.resolve, { reference: link.reference }),
    ).toMatchObject({ kind: "check" });
    expect(
      (await t.run((ctx) => ctx.db.get("personalInvitations", link._id)))
        ?.acceptedAt,
    ).toBeUndefined();
    vi.setSystemTime(Date.now() + 1000);
    await enter(link.reference);
    expect(
      (await t.run((ctx) => ctx.db.get("personalInvitations", link._id)))
        ?.acceptedAt,
    ).toBe(Date.now());
    expect((await entry(1))?.entryStatus).toBe(paid ? "pending" : "confirmed");
  },
);

test("removing a draft clears the unsent address and list membership", async () => {
  const { owner, event } = await fixture();
  const list = { ...event, listName: "Remove", paginationOpts };
  await owner.mutation(invites.send, {
    ...event,
    email: playerIdentity(1).email,
    listName: list.listName,
    draft: true,
  });
  const [draft] = (await owner.query(invites.list, list)).page;
  await owner.mutation(invites.revoke, {
    id: draft._id,
    version: draft.version,
  });
  expect((await owner.query(invites.list, list)).page).toEqual([]);
});

test("a cancelled entrant cannot use a stale optional link before the expiry job runs", async () => {
  const { t, event, player, register, cancel, send, entry } = await fixture();
  await register(1);
  await cancel(1);
  const link = await send(1);
  const target = { reference: link.reference };
  vi.setSystemTime(link.expiresAt);
  expect(await player(1).query(invites.resolve, target)).toMatchObject({
    kind: "check",
  });
  expect(
    await player(1).mutation(lifecycle.openPersonalInvitation, target),
  ).toBeNull();
  await expect(register(1, link.reference)).rejects.toThrow("unavailable");
  expect((await entry(1))?.entryStatus).toBe("cancelled");
  expect(
    (await t.run((ctx) => ctx.db.get("personalInvitations", link._id)))
      ?.acceptedAt,
  ).toBeUndefined();
  await t.mutation(internal.personalInvitations.expire, {
    id: link._id,
    version: link.version,
  });
  expect(await player(1).query(invites.resolve, target)).toMatchObject({
    kind: "entry",
  });
  await player(1).mutation(registrations.registerSelf, {
    ...event,
    expectedRevision: (await entry(1))!.admissionRevision,
  });
  expect((await entry(1))?.entryStatus).toBe("confirmed");
});

test("an old restoration cannot recreate expired payment offers or qualifying answers", async () => {
  const {
    t,
    owner,
    event,
    register,
    entry,
    order,
    revision,
    cancel,
    fee,
    tournament,
  } = await fixture({ qualifier: true });
  await fee();
  const registrationId = await register(1, undefined, filing);
  await cancel(1);
  const { page } = await owner.query(registrations.listRegistrationPage, {
    ...event,
    paginationOpts,
  });
  const restore = {
    registrationId,
    ...(await revision(1)),
    filingVersion: page[0].filingVersion,
    answers: filing,
  };
  await expect(
    owner.mutation(registrations.reinstateRegistration, {
      ...restore,
      expectedRevision: undefined,
    }),
  ).rejects.toThrow("Registration changed");
  await owner.mutation(registrations.reinstateRegistration, restore);
  const offer = (await order(1))!;
  vi.setSystemTime(offer.offerExpiresAt!);
  await t.mutation(workers.expireOffer, { orderId: offer.orderId });
  expect((await entry(1))?.entryStatus).toBe("cancelled");
  await expect(
    owner.mutation(registrations.reinstateRegistration, restore),
  ).rejects.toThrow("Registration changed");
  expect(
    await t.run((ctx) => ctx.db.query("registrationAnswers").first()),
  ).toBeNull();
  expect((await tournament())?.openOffers).toBe(0);
});

test("a new checkout can claim a cancelled Guest on sign-in but a stale retry cannot reopen it", async () => {
  const { t, event, player, owner, entry, send, fee, cancel, order } =
    await fixture({
      automaticWaitlist: false,
      inviteOnly: true,
      qualifier: true,
    });
  await fee();
  const link = await send(1);
  const registrationId = await owner.mutation(registrations.enrollPlayer, {
    ...event,
    email: link.email,
    answers: filing,
  });
  await organizerDrop(owner, registrationId);
  expect(await entry(1)).toBeNull();
  const preview = await player(1).mutation(lifecycle.openPersonalInvitation, {
    reference: link.reference,
  });
  const expectedCancelledFiling =
    preview?.event.joinAccess.cancelledGuestFiling;
  expect(expectedCancelledFiling).toBeTruthy();
  const args = {
    ...event,
    expectedCancelledFiling,
    personalInvitation: link.reference,
    answers: filing,
  };
  await expect(
    player(1).mutation(checkout.beginEntryCheckout, {
      ...args,
      expectedCancelledFiling: undefined,
    }),
  ).rejects.toThrow("changed");
  expect(await entry(1)).toBeNull();
  await expect(
    player(1).mutation(checkout.beginEntryCheckout, args),
  ).resolves.toMatchObject({ kind: "checkout" });
  expect(await entry(1)).toMatchObject({
    _id: registrationId,
    entryStatus: "pending",
  });
  const accepted = await t.run((ctx) =>
    ctx.db.get("personalInvitations", link._id),
  );
  expect(accepted?.acceptedAt).toBeTypeOf("number");
  await cancel(1);
  await expect(
    player(1).mutation(checkout.beginEntryCheckout, args),
  ).rejects.toThrow("changed");
  expect((await entry(1))?.entryStatus).toBe("cancelled");
  expect((await order(1))?.status).toBe("canceled");
  expect(
    await t.run((ctx) => ctx.db.get("personalInvitations", link._id)),
  ).toEqual(accepted);
  expect(await player(1).query(privacy.mine, { registrationId })).toBeNull();
});

test.each([false, true])(
  "replaying optional invitation acceptance after cancellation cannot refile answers, paid %s",
  async (paid) => {
    const {
      event,
      player,
      send,
      fee,
      register,
      entry,
      revision,
      order,
      cancel,
      tournament,
    } = await fixture({ automaticWaitlist: false, qualifier: true });
    if (paid) await fee();
    for (const n of [1, 2]) {
      // Include the first acceptance on a previously unversioned row.
      if (n === 2) {
        if (paid)
          await player(n).mutation(checkout.beginEntryCheckout, {
            ...event,
            answers: filing,
          });
        else await register(n, undefined, filing);
        await cancel(n);
      }
      const link = await send(n);
      const args = {
        ...event,
        personalInvitation: link.reference,
        answers: filing,
        ...(await revision(n)),
      };
      const submit = (request: typeof args) =>
        paid
          ? player(n).mutation(checkout.beginEntryCheckout, request)
          : player(n).mutation(registrations.registerSelf, request);
      await submit(args);
      const target = { registrationId: (await entry(n))!._id };
      await cancel(n);
      const closed = await order(n);
      await expect(submit(args)).rejects.toThrow("Registration changed");
      expect((await entry(n))?.entryStatus).toBe("cancelled");
      expect(await player(n).query(privacy.mine, target)).toBeNull();
      expect(await order(n)).toEqual(closed);
      expect((await tournament())?.confirmedRegistrationCount).toBe(0);
      await submit({ ...args, ...(await revision(n)) });
      expect((await entry(n))?.entryStatus).toBe(
        paid ? "pending" : "confirmed",
      );
      await cancel(n);
    }
  },
);

test("a stale restoration cannot undo a later competitive drop", async () => {
  const { event, owner, register, entry, revision, cancel } = await fixture();
  const registrationId = await register(1);
  await cancel(1);
  const restore = { registrationId, ...(await revision(1)) };
  await register(1);
  await register(2);
  await owner.mutation(rounds.startTournament, event);
  await organizerDrop(owner, registrationId);
  await expect(
    owner.mutation(registrations.reinstateRegistration, restore),
  ).rejects.toThrow("Registration changed");
  expect((await entry(1))?.participationStatus).toBe("dropped");
  const firstDrop = await reviewReinstatement(owner, registrationId);
  expect(firstDrop.expectedRevision).toBeTruthy();
  await owner.mutation(registrations.reinstateRegistration, firstDrop);
  await organizerDrop(owner, registrationId);
  const secondDrop = await reviewReinstatement(owner, registrationId);
  expect(secondDrop.expectedRevision).toBe(firstDrop.expectedRevision);
  await expect(
    owner.mutation(registrations.reinstateRegistration, firstDrop),
  ).rejects.toThrow("Registration changed");
  await owner.mutation(registrations.reinstateRegistration, secondDrop);
  expect((await entry(1))?.participationStatus).toBe("active");
});

test("suspending the organization pauses the waitlist until it is reinstated", async () => {
  const { t, tournament, register, cancel, entry } = await fixture();
  const { organizationId } = (await tournament())!;
  const decision = { organizationId, reviewer: "Operator" };
  const reviews = internal.organizationReviews;
  const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers);
  for (const n of [1, 2, 3]) await register(n);
  await t.mutation(reviews.suspend, { ...decision, reason: "Impersonation" });
  await settle();
  await cancel(1);
  await settle();
  expect(await entry(3)).toMatchObject({ entryStatus: "waitlisted" });
  await t.mutation(reviews.reinstate, decision);
  await settle();
  expect(await entry(3)).toMatchObject({ entryStatus: "confirmed" });
});

test("a promotion that lands between suspension and its sweep is not lost", async () => {
  const { t, tournament, register, cancel, entry, advance } = await fixture();
  const { organizationId } = (await tournament())!;
  const decision = { organizationId, reviewer: "Operator" };
  const reviews = internal.organizationReviews;
  for (const n of [1, 2, 3]) await register(n);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  await cancel(1);
  await t.mutation(reviews.suspend, { ...decision, reason: "Impersonation" });
  await advance();
  await t.mutation(reviews.reinstate, decision);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await entry(3)).toMatchObject({ entryStatus: "confirmed" });
});
