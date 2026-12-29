import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { patchOrder } from "./model/payments";
import {
  cancelRegistrationAsPlayer,
  organizerIdentity,
  playerIdentity,
  rawSeed,
  seedOrganizer,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

// Keep the real gateway and its response checks. The SDK double has no transport
// and exposes only the single platform GET.
const retrieve = vi.hoisted(() => vi.fn());
const secret = vi.hoisted(() => vi.fn(() => "rk_test_fake"));
vi.mock("stripe", () => ({
  default: class {
    static createFetchHttpClient() {
      return {};
    }
    charges = { retrieve };
  },
}));
vi.mock("./stripe/config", async (original) => ({
  ...(await original<typeof import("./stripe/config")>()),
  requireStripeSecretKey: secret,
  isStripeConfigured: () => true,
}));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 11, 18));
  retrieve.mockReset();
  secret.mockReset();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const fees = api.payments.fees;
const paginationOpts = { numItems: 8, cursor: null };
async function fixture() {
  const t = createConvexTest();
  const { organizationId, userId } = await seedOrganizer(t);
  const owner = t.withIdentity(organizerIdentity);
  const player = t.withIdentity(playerIdentity(1));
  await rawSeed(
    t,
    "Connect onboarding is outside this isolated fixture",
    async (ctx) => {
      await ctx.db.insert("organizationStripeAccounts", {
        organizationId,
        stripeAccountId: "acct_recipient",
        country: "us",
        transfersCapabilityStatus: "active",
        payoutsReady: true,
        createdBy: userId,
        updatedAt: Date.now(),
      });
    },
  );
  const startDate = Date.UTC(2027, 5, 12);
  const tournamentId = await owner.mutation(
    api.tournaments.lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name: "Cup",
      startDate,
      playerCapacity: 16,
      format: "modern",
      isTestEvent: false,
      phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
    },
  );
  await owner.mutation(api.tournaments.lifecycle.updateTournamentSetup, {
    tournamentId,
    entryFeeCents: 2000,
  });
  await owner.mutation(api.tournaments.lifecycle.publishTournament, {
    tournamentId,
  });
  const begin = await player.mutation(
    internal.payments.checkout.beginEntryCheckout,
    { tournamentId },
  );
  if (begin.kind !== "checkout") throw new Error("Expected checkout");

  async function pay(
    attempt: { orderId: Id<"paymentOrders">; checkoutAttempt: number },
    id: string,
  ) {
    const { orderId, checkoutAttempt } = attempt;
    const sessionId = "cs_test_" + id;
    await t.mutation(internal.payments.checkout.attachCheckoutSession, {
      orderId,
      checkoutAttempt,
      stripeCheckoutSessionId: sessionId,
    });
    await t.mutation(internal.payments.webhooks.handleCheckoutCompleted, {
      stripeEventId: "evt_" + id,
      orderId,
      sessionId,
      stripePaymentIntentId: "pi_" + id,
      stripeChargeId: "ch_" + id,
    });
    const order = (await t.run((ctx) => ctx.db.get("paymentOrders", orderId)))!;
    const args = { organizationId, orderId };
    return {
      order,
      args,
      read: () => t.run((ctx) => ctx.db.get("paymentOrders", orderId)),
      check: () => owner.action(fees.checkChargeFee, args),
      change: (patch: Partial<Doc<"paymentOrders">>) =>
        rawSeed(t, "Simulate a racing or inconsistent order", (ctx) =>
          patchOrder(ctx, order, patch),
        ),
    };
  }
  async function badge() {
    const conventionId = await owner.mutation(
      api.conventions.lifecycle.createConvention,
      {
        organizationId,
        name: "Expo",
        startDate,
        endDate: startDate + 86400000,
        playerCapacity: 50,
      },
    );
    const [ticket] = await owner.query(
      api.conventions.ticketTypes.listTicketTypesForOrganizer,
      { conventionId, now: Date.now() },
    );
    const ticketTypeId = ticket!._id;
    await owner.mutation(api.conventions.ticketTypes.updateTicketType, {
      ticketTypeId,
      name: "Pass",
      priceCents: 3000,
    });
    await owner.mutation(api.conventions.lifecycle.publishConvention, {
      conventionId,
    });
    return pay(
      await player.mutation(internal.payments.checkout.beginBadgeCheckout, {
        conventionId,
        ticketTypeId,
      }),
      "badge",
    );
  }
  async function role(role: "staff" | "admin") {
    await rawSeed(
      t,
      "Change payment permission during the provider read",
      async (ctx) => {
        const membership = await ctx.db
          .query("organizationMemberships")
          .withIndex("by_organizationId", (q) =>
            q.eq("organizationId", organizationId),
          )
          .unique();
        await ctx.db.patch("organizationMemberships", membership!._id, {
          role,
        });
      },
    );
  }
  const entry = await pay(begin, "entry");
  const list = { organizationId, paginationOpts };
  return { t, owner, player, entry, badge, role, list, tournamentId };
}

function charge(order: Doc<"paymentOrders">, delta = 13) {
  const { totalCents: amount, processingFeeCents } = order.amountBreakdown;
  const fee = processingFeeCents + delta;
  return {
    object: "charge",
    id: order.stripeChargeId,
    payment_intent: order.stripePaymentIntentId,
    transfer_group: "order:" + order._id,
    livemode: false,
    application: null,
    on_behalf_of: null,
    transfer_data: null,
    source_transfer: null,
    application_fee: null,
    application_fee_amount: null,
    status: "succeeded",
    paid: true,
    captured: true,
    currency: "usd",
    amount,
    amount_captured: amount,
    billing_details: { name: "Private" },
    balance_transaction: {
      id: "txn_" + order.stripeChargeId,
      object: "balance_transaction",
      type: "charge",
      source: order.stripeChargeId,
      currency: "usd",
      amount,
      fee,
      net: amount - fee,
      exchange_rate: null,
      status: "pending",
      fee_details: [
        { type: "stripe_fee", application: null, amount: fee, currency: "usd" },
      ],
    },
  };
}

test("entry and badge fees use frozen estimates, remain private and never reprice or replay", async () => {
  const { t, owner, player, entry, badge, role, list, tournamentId } =
    await fixture();
  const pass = await badge();
  const playerView = () =>
    player.query(api.payments.queries.getMyEntryOrder, {
      tournamentId,
      now: Date.now(),
    });
  const { publicCode } = (await t.run((ctx) =>
    ctx.db.get("tournaments", tournamentId),
  ))!;
  const appView = () =>
    player.query(api.payments.queries.getMyEntryPayment, {
      publicCode,
      expectedSubject: playerIdentity(1).subject,
    });
  const beforeApp = await appView();
  expect(beforeApp).toMatchObject({
    confirmed: true,
    order: {
      orderId: entry.order._id,
      status: "paid",
      totalCents: entry.order.amountBreakdown.totalCents,
    },
  });
  const before = await playerView();
  for (const [item, delta] of [
    [entry, 13],
    [pass, -5],
  ] as const) {
    if (item === pass) await role("admin");
    const { order } = item;
    const registration = await t.run((ctx) => ctx.db.get(order.registrationId));
    const response = charge(order, delta);
    retrieve.mockResolvedValueOnce(response);
    await expect(item.check()).resolves.toBe("recorded");
    expect(retrieve).toHaveBeenLastCalledWith(
      order.stripeChargeId,
      { expand: ["balance_transaction"] },
      { maxNetworkRetries: 0, timeout: 10000 },
    );
    const saved = await item.read();
    expect(saved).toEqual({
      ...order,
      chargeFee: {
        chargeId: order.stripeChargeId,
        paymentIntentId: order.stripePaymentIntentId,
        totalCents: order.amountBreakdown.totalCents,
        estimatedCents: order.amountBreakdown.processingFeeCents,
        balanceTransactionId: response.balance_transaction.id,
        actualCents: response.balance_transaction.fee,
        checkedAt: expect.any(Number),
      },
    });
    expect(await t.run((ctx) => ctx.db.get(order.registrationId))).toEqual(
      registration,
    );
    vi.advanceTimersByTime(1);
    await expect(item.check()).resolves.toBe("recorded");
    expect(await item.read()).toEqual(saved);
  }
  expect(retrieve).toHaveBeenCalledTimes(2);
  expect(await playerView()).toEqual(before);
  expect(await appView()).toEqual(beforeApp);
  expect(await t.run((ctx) => ctx.db.query("paymentRefunds").take(1))).toEqual(
    [],
  );
  const { page } = await owner.query(fees.listChargeFees, list);
  expect(page).toHaveLength(2);
  expect(page).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "tournament",
        verified: expect.objectContaining({ varianceCents: 13 }),
      }),
      expect.objectContaining({
        kind: "convention",
        verified: expect.objectContaining({ varianceCents: -5 }),
      }),
    ]),
  );
  expect(JSON.stringify(page)).not.toMatch(
    /ch_entry|pi_entry|txn_|acct_|Private|userId|participantId/,
  );
  await expect(
    owner.query(fees.listChargeFees, {
      ...list,
      paginationOpts: { numItems: 33, cursor: null },
    }),
  ).rejects.toThrow(/Page size/);
});

test("a delayed expansion, SDK failure or unsupported breakdown never records a guess", async () => {
  const { entry } = await fixture();
  const good = charge(entry.order, 0);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  secret.mockImplementationOnce(() => {
    throw new Error("private configuration");
  });
  await expect(entry.check()).resolves.toBe("unavailable");
  expect(retrieve).not.toHaveBeenCalled();
  retrieve.mockRejectedValueOnce(
    Object.assign(new Error("private provider message"), {
      type: "StripePermissionError",
      code: "private",
    }),
  );
  await expect(entry.check()).resolves.toBe("unavailable");
  for (const failure of [
    Object.assign(new Error(), { type: "StripeConnectionError" }),
    Object.assign(new Error(), { type: "StripeRateLimitError" }),
    "private non-error",
  ]) {
    retrieve.mockRejectedValueOnce(failure);
    await expect(entry.check()).resolves.toBe("unavailable");
  }
  expect(warn.mock.calls).toEqual([
    ["Charge fee lookup failed", "configuration"],
    ["Charge fee lookup failed", "access"],
    ["Charge fee lookup failed", "connection"],
    ["Charge fee lookup failed", "rate limit"],
    ["Charge fee lookup failed", "unknown"],
  ]);
  for (const balance_transaction of [null, "txn_later"]) {
    retrieve.mockResolvedValueOnce({ ...good, balance_transaction });
    await expect(entry.check()).resolves.toBe("pending");
  }
  for (const fee_details of [
    [],
    [{ type: "tax", amount: good.balance_transaction.fee, currency: "usd" }],
  ]) {
    retrieve.mockResolvedValueOnce({
      ...good,
      balance_transaction: { ...good.balance_transaction, fee_details },
    });
    await expect(entry.check()).resolves.toBe("unavailable");
  }
  expect(await entry.read()).toEqual(entry.order);
  retrieve.mockResolvedValueOnce(good);
  await expect(entry.check()).resolves.toBe("recorded");
});

test("wrong charge, account, intent, amounts, currency, transaction and fee components fail closed", async () => {
  const { entry } = await fixture();
  const good = charge(entry.order);
  const tx = good.balance_transaction;
  const badTransactions = [
    { id: "" },
    { object: "refund" },
    { source: "ch_another" },
    { exchange_rate: 1.5 },
    { type: "refund" },
    { currency: "eur" },
    { amount: 1 },
    { net: 1 },
    { fee: -1 },
    { fee: 1.5 },
    { fee_details: [{ ...tx.fee_details[0], currency: "eur" }] },
    { fee_details: [{ ...tx.fee_details[0], amount: tx.fee + 1 }] },
    { fee_details: [{ ...tx.fee_details[0], application: "ca_other" }] },
    {
      fee_details: [
        { ...tx.fee_details[0], amount: -1 },
        { ...tx.fee_details[0], amount: tx.fee + 1 },
      ],
    },
  ];
  for (const wrong of [
    { id: "ch_other" },
    { payment_intent: "pi_other" },
    { transfer_group: "order:other" },
    { livemode: true },
    { application: "ca_other" },
    { on_behalf_of: "acct_other" },
    { transfer_data: { destination: "acct_other" } },
    { source_transfer: "tr_other" },
    { transfer: "tr_other" },
    { application_fee: "fee_other" },
    { status: "failed" },
    { paid: false },
    { captured: false },
    { amount: 1 },
    { amount_captured: 1 },
    { currency: "eur" },
    ...badTransactions.map((patch) => ({
      balance_transaction: { ...tx, ...patch },
    })),
  ]) {
    retrieve.mockResolvedValueOnce({ ...good, ...wrong });
    await expect(entry.check()).resolves.toBe("mismatch");
  }
  expect(await entry.read()).toEqual(entry.order);
});

test("authorization is repeated after the lookup and no staff, player or anonymous reads reach Stripe", async () => {
  const { t, owner, player, entry, role, list } = await fixture();
  retrieve.mockImplementationOnce(async () => {
    await role("staff");
    return charge(entry.order);
  });
  await expect(entry.check()).rejects.toThrow();
  for (const caller of [t, player, owner]) {
    await expect(caller.query(fees.listChargeFees, list)).rejects.toThrow();
    await expect(
      caller.action(fees.checkChargeFee, entry.args),
    ).rejects.toThrow();
  }
  expect(retrieve).toHaveBeenCalledTimes(1);
  expect(await entry.read()).toEqual(entry.order);
});

test("a dispute during the read invalidates it, later checks preserve the dispute and cannot claim a transaction twice", async () => {
  const { t, owner, list, entry, badge } = await fixture();
  const good = charge(entry.order);
  retrieve.mockImplementationOnce(async () => {
    await t.mutation(internal.payments.webhooks.handleDisputeCreated, {
      stripeEventId: "evt_dispute",
      stripeChargeId: "ch_entry",
    });
    return good;
  });
  await expect(entry.check()).resolves.toBe("stale");
  expect((await entry.read())?.chargeFee).toBeUndefined();
  retrieve.mockResolvedValueOnce(good);
  await expect(entry.check()).resolves.toBe("recorded");
  expect((await entry.read())?.status).toBe("disputed");
  const pass = await badge();
  const other = charge(pass.order);
  other.balance_transaction.id = good.balance_transaction.id;
  retrieve.mockResolvedValueOnce(other);
  await expect(pass.check()).resolves.toBe("mismatch");
  await pass.change({ stripeChargeId: "ch_entry" });
  await expect(pass.check()).resolves.toBe("invalid");
  const { page } = await owner.query(fees.listChargeFees, list);
  expect(page.map((row) => row.verified)).toEqual([null, null]);
  expect(retrieve).toHaveBeenCalledTimes(3);
});

test("out-of-order checks cannot replace a verified result and stale charge references never display it", async () => {
  const { owner, entry, list } = await fixture();
  const expected = await owner.mutation(
    internal.payments.fees.beginChargeFeeCheck,
    entry.args,
  );
  if (typeof expected === "string") throw new Error("Expected eligible charge");
  retrieve.mockResolvedValueOnce(charge(entry.order));
  await entry.check();
  const saved = await entry.read();
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  await expect(
    owner.mutation(internal.payments.fees.finishChargeFeeCheck, {
      expected,
      observation: {
        result: "verified",
        balanceTransactionId: "txn_other",
        actualCents: 1,
      },
    }),
  ).resolves.toBe("mismatch");
  await expect(
    owner.mutation(internal.payments.fees.finishChargeFeeCheck, {
      expected,
      observation: { result: "mismatch" },
    }),
  ).resolves.toBe("mismatch");
  expect(warn.mock.calls).toEqual([
    ["Conflicting charge fee observation"],
    ["Conflicting charge fee observation"],
  ]);
  expect(await entry.read()).toEqual(saved);
  await entry.change({ stripeChargeId: "ch_changed" });
  await expect(entry.check()).resolves.toBe("invalid");
  expect(
    (await owner.query(fees.listChargeFees, list)).page[0]?.verified,
  ).toBeNull();
});

test("missing charge, intent, unpaid status and wrong order currency are refused locally", async () => {
  const { entry } = await fixture();
  for (const patch of [
    { stripeChargeId: undefined },
    { stripePaymentIntentId: undefined },
    { status: "awaiting_payment" as const },
    { amountBreakdown: { ...entry.order.amountBreakdown, currency: "eur" } },
  ]) {
    await entry.change({
      stripeChargeId: "ch_entry",
      stripePaymentIntentId: "pi_entry",
      status: "paid",
      ...patch,
    });
    await expect(entry.check()).resolves.toBe("invalid");
  }
  expect(retrieve).not.toHaveBeenCalled();
});

test("owning another organization grants no access even if an order's organization stamp drifts", async () => {
  const { player, entry } = await fixture();
  const { organizationId } = await player.mutation(
    api.organizations.createOrganizerOrganization,
    { name: "Elsewhere" },
  );
  const check = () =>
    player.action(fees.checkChargeFee, { ...entry.args, organizationId });
  await expect(check()).resolves.toBe("invalid");
  await entry.change({ organizationId });
  expect(
    (
      await player.query(fees.listChargeFees, {
        organizationId,
        paginationOpts,
      })
    ).page,
  ).toEqual([]);
  await expect(check()).resolves.toBe("invalid");
  expect(retrieve).not.toHaveBeenCalled();
});

test("the fee is for the original charge after full or partial refunds", async () => {
  const { entry, badge } = await fixture();
  const pass = await badge();
  for (const [item, status] of [
    [entry, "refunded"],
    [pass, "partially_refunded"],
  ] as const) {
    await item.change({ status });
    const response = charge(item.order);
    retrieve.mockResolvedValueOnce({
      ...response,
      amount_refunded: status === "refunded" ? response.amount : 100,
    });
    await expect(item.check()).resolves.toBe("recorded");
    expect(await item.read()).toMatchObject({
      status,
      chargeFee: { actualCents: response.balance_transaction.fee },
    });
  }
});

test("the caller's fee budget stops retries before another provider read", async () => {
  const { entry } = await fixture();
  retrieve.mockResolvedValue({
    ...charge(entry.order),
    balance_transaction: null,
  });
  for (let index = 0; index < 40; index++)
    await expect(entry.check()).resolves.toBe("pending");
  await expect(entry.check()).rejects.toMatchObject({
    data: expect.objectContaining({
      kind: "RateLimited",
      name: "checkChargeFee",
    }),
  });
  expect(retrieve).toHaveBeenCalledTimes(40);
});

test("a higher actual fee leaves the cancellation refund and payout deduction at the original quote", async () => {
  const { t, player, tournamentId, entry } = await fixture();
  const { totalCents, processingFeeCents } = entry.order.amountBreakdown;
  retrieve.mockResolvedValueOnce(charge(entry.order, 23));
  await expect(entry.check()).resolves.toBe("recorded");
  await cancelRegistrationAsPlayer(player, tournamentId);
  const refund = await t.run((ctx) =>
    ctx.db
      .query("paymentRefunds")
      .withIndex("by_orderId", (q) => q.eq("orderId", entry.order._id))
      .unique(),
  );
  expect(refund).toMatchObject({
    amountCents: totalCents,
    absorbedFeeCents: processingFeeCents,
    status: "pending",
  });
});

test("a py_ charge uses the same payment transaction and mode checks", async () => {
  const { entry } = await fixture();
  await entry.change({ stripeChargeId: "py_entry" });
  const response = charge((await entry.read())!);
  response.balance_transaction.type = "payment";
  secret.mockReturnValue("rk_live_fake");
  retrieve.mockResolvedValueOnce(response);
  await expect(entry.check()).resolves.toBe("mismatch");
  retrieve.mockResolvedValueOnce({ ...response, livemode: true });
  await expect(entry.check()).resolves.toBe("recorded");
  expect((await entry.read())?.chargeFee?.chargeId).toBe("py_entry");
});

test("the paid history pages newest first and excludes unpaid orders", async () => {
  const { owner, list, entry, badge } = await fixture();
  vi.advanceTimersByTime(1000);
  const pass = await badge();
  const page = (cursor: string | null) =>
    owner.query(fees.listChargeFees, {
      ...list,
      paginationOpts: { cursor, numItems: 1, maximumRowsRead: 1 },
    });
  const first = await page(null);
  expect(first.page.map((row) => row.orderId)).toEqual([pass.order._id]);
  expect(first.isDone).toBe(false);
  expect(
    (await page(first.continueCursor)).page.map((row) => row.orderId),
  ).toEqual([entry.order._id]);
  await pass.change({
    status: "expired",
    paidAt: undefined,
    stripeChargeId: undefined,
    stripePaymentIntentId: undefined,
  });
  expect(
    (await owner.query(fees.listChargeFees, list)).page.map(
      (row) => row.orderId,
    ),
  ).toEqual([entry.order._id]);
});
