import Stripe from "stripe";
import { expect, test } from "vitest";

import { getStripeGateway } from "./stripe/client";

// The webhook route suites mock the gateway, so the real signature checks are
// tested here. Verification is local: nothing reaches Stripe.

const SECRET = "whsec_test";
const gateway = getStripeGateway("rk_test_fake");

async function sign(payload: string, secret = SECRET) {
  return await new Stripe(
    "rk_test_fake",
  ).webhooks.generateTestHeaderStringAsync({
    payload,
    secret,
    cryptoProvider: Stripe.createSubtleCryptoProvider(),
  });
}

const accountEvent = JSON.stringify({
  id: "evt_account",
  object: "v2.core.event",
  type: "v2.core.account[configuration.recipient].capability_status_updated",
  created: "2026-10-01T00:00:00.000Z",
  livemode: false,
  related_object: {
    id: "acct_1",
    type: "v2.core.account",
    url: "/v2/core/accounts/acct_1",
  },
});
const snapshotEvent = JSON.stringify({
  id: "evt_refund",
  object: "event",
  type: "refund.created",
  data: { object: { id: "re_1", object: "refund" } },
});

test("account events name their account only when the signature verifies", async () => {
  const read = async (payload: string, signature: string) =>
    await gateway.constructAccountEventNotification({
      payload,
      signature,
      secret: SECRET,
    });
  const signature = await sign(accountEvent);
  expect(await read(accountEvent, signature)).toEqual({
    type: "v2.core.account[configuration.recipient].capability_status_updated",
    stripeAccountId: "acct_1",
  });
  // Stripe also sends signed events that are about no account.
  const { related_object: _, ...rest } = JSON.parse(accountEvent);
  const ping = JSON.stringify({
    ...rest,
    type: "v2.core.event_destination.ping",
  });
  expect(await read(ping, await sign(ping))).toEqual({
    type: "v2.core.event_destination.ping",
    stripeAccountId: null,
  });
  await expect(
    read(accountEvent, await sign(accountEvent, "whsec_other")),
  ).rejects.toThrow(/signature/i);
  await expect(
    read(accountEvent.replaceAll("acct_1", "acct_2"), signature),
  ).rejects.toThrow(/signature/i);
});

test("payment events are read only when the signature verifies", async () => {
  const read = async (payload: string, signature: string) =>
    await gateway.constructWebhookEvent({ payload, signature, secret: SECRET });
  const signature = await sign(snapshotEvent);
  expect(await read(snapshotEvent, signature)).toMatchObject({
    id: "evt_refund",
    type: "refund.created",
  });
  await expect(
    read(snapshotEvent, await sign(snapshotEvent, "whsec_other")),
  ).rejects.toThrow(/signature/i);
  await expect(
    read(snapshotEvent.replaceAll("re_1", "re_2"), signature),
  ).rejects.toThrow(/signature/i);
});
