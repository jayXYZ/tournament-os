import { afterEach, expect, test, vi } from "vitest";

import { getStripeGateway } from "./stripe/client";

// The real gateway over a fake transport: what it makes of Stripe refusing to
// capture a card hold (payments/holds.ts).

afterEach(() => {
  vi.unstubAllGlobals();
});

function stripeAnswers(refusal: object, intentStatus: string) {
  vi.stubGlobal("fetch", (url: string) =>
    Promise.resolve(
      url.endsWith("/capture")
        ? Response.json({ error: refusal }, { status: 402 })
        : Response.json({
            id: "pi_1",
            object: "payment_intent",
            status: intentStatus,
            latest_charge: "ch_1",
          }),
    ),
  );
  return getStripeGateway("rk_test_fake").captureHold({
    paymentIntentId: "pi_1",
  });
}

const declined = {
  type: "card_error",
  code: "charge_expired_for_capture",
  message: "The hold ran out.",
};

test("a refused capture reports a hold that is gone", async () => {
  await expect(stripeAnswers(declined, "canceled")).resolves.toEqual({
    state: "released",
    chargeId: "ch_1",
  });
});

test("a refused capture is asked again while the card is still held", async () => {
  await expect(stripeAnswers(declined, "requires_capture")).rejects.toThrow(
    "The hold ran out.",
  );
});
