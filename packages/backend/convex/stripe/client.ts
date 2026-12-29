import Stripe from "stripe";

import {
  readChargeFee,
  type ChargeFeeRequest,
  type ChargeFeeResult,
} from "./chargeFee";
import { isDefinitiveStripeFailure } from "./errors";

import type { StripeCountry } from "@paper-pairings/shared/payment-fees";

// Every Stripe API call funnels through this gateway so behavioral specs can
// mock one module and the rest of the payments code never touches the SDK.
// It runs in Convex's default runtime — the fetch HTTP client replaces
// stripe-node's Node transport and webhook verification uses the
// SubtleCrypto provider — so no payments file needs "use node".
//
// Connect architecture (see the stripe-payments plan): organizations get
// recipient-configured v2 connected accounts (express dashboard, platform
// owns fees and losses) and are paid by separate charges and transfers, so
// no account here ever accepts payments itself.

// Pinned to the installed SDK's version: stripe-node's types reflect only
// its latest API version, so `satisfies` fails typecheck the moment the SDK
// moves on without this constant following.
export const STRIPE_API_VERSION =
  "2026-09-30.endive" satisfies Stripe.LatestApiVersion;

// Mirrors Stripe's recipient `stripe_transfers` capability status enum
// (validators.ts stripeTransfersCapabilityStatusValidator stores it).
export type TransfersCapabilityStatus =
  | "pending"
  | "active"
  | "restricted"
  | "rejected"
  | "unsupported";

export type StripeWebhookEvent = Stripe.Event;

// A refund's lifecycle status as the gateway reports it. stripe-node types
// the field as string | null; anything unrecognized reads as "pending" —
// the safe reading, since the refund.updated webhook settles pending rows.
export type StripeRefundStatus =
  | "pending"
  | "requires_action"
  | "succeeded"
  | "failed"
  | "canceled";

function refundStatusFromStripe(status: string | null): StripeRefundStatus {
  return status === "succeeded" ||
    status === "failed" ||
    status === "canceled" ||
    status === "requires_action"
    ? status
    : "pending";
}

// A verified v2 thin event notification, reduced to what the account-status
// route acts on: the event type and the connected account it concerns.
export type StripeAccountEventNotification = {
  type: string;
  stripeAccountId: string | null;
};

// What Stripe holds for a card hold's PaymentIntent.
export type StripeHold = {
  state: "held" | "captured" | "released";
  chargeId: string | null;
};

function holdFromIntent(intent: Stripe.PaymentIntent): StripeHold {
  const charge = intent.latest_charge;
  return {
    state:
      intent.status === "succeeded"
        ? "captured"
        : intent.status === "requires_capture" || intent.status === "processing"
          ? "held"
          : "released",
    chargeId: typeof charge === "string" ? charge : (charge?.id ?? null),
  };
}

export interface StripeGateway {
  createRecipientAccount(args: {
    organizationId: string;
    displayName: string;
    // Required by Stripe whenever configuration.recipient is supplied.
    contactEmail: string;
    // Fixed for the account's lifetime; see SUPPORTED_STRIPE_COUNTRIES.
    country: StripeCountry;
  }): Promise<{ stripeAccountId: string }>;
  createOnboardingLink(args: {
    stripeAccountId: string;
    returnUrl: string;
    refreshUrl: string;
  }): Promise<{ url: string }>;
  retrieveTransfersCapabilityStatus(args: {
    stripeAccountId: string;
  }): Promise<TransfersCapabilityStatus>;
  // Single-use login link into the connected account's Express Dashboard
  // (balance, upcoming payouts, bank account) — the access path Stripe
  // prescribes for dashboard: "express" accounts.
  createDashboardLoginLink(args: {
    stripeAccountId: string;
  }): Promise<{ url: string }>;
  createCheckoutSession(args: {
    orderId: string;
    productName: string;
    totalCents: number;
    // Authorize the card and charge it later (captureHold). The value is the
    // end of the on-demand day the session is for, and stays with it.
    holdDay?: number;
    transferGroup: string;
    successUrl: string;
    cancelUrl: string;
    idempotencyKey: string;
  }): Promise<{ sessionId: string; url: string }>;
  expireCheckoutSession(args: { sessionId: string }): Promise<void>;
  retrieveCheckoutSessionStatus(args: {
    sessionId: string;
  }): Promise<"open" | "complete" | "expired">;
  retrievePaymentIntentCharge(args: {
    paymentIntentId: string;
  }): Promise<{ chargeId: string | null }>;
  retrieveHold(args: { paymentIntentId: string }): Promise<StripeHold>;
  // Both report the state the PaymentIntent ends in, whether this call or an
  // earlier one put it there, so a caller may simply ask again.
  captureHold(args: { paymentIntentId: string }): Promise<StripeHold>;
  releaseHold(args: { paymentIntentId: string }): Promise<StripeHold>;
  retrieveChargeFee(args: ChargeFeeRequest): Promise<ChargeFeeResult>;
  createRefund(args: {
    chargeId: string;
    amountCents: number;
    // Our paymentRefunds row id, stamped into the refund's metadata so
    // reconciliation can find the row even if the result write was lost.
    refundRowId: string;
    idempotencyKey: string;
  }): Promise<{
    stripeRefundId: string;
    // Stripe's status on the created refund: acceptance of the creation
    // request is not success (bank refunds sit pending for days and can
    // still fail), so callers must settle rows from this, not from the call
    // returning.
    status: StripeRefundStatus;
  }>;
  // The refund stamped with this row on the charge — one an earlier
  // createRefund call left, or a replacement an operator stamped by hand
  // (docs/refund-recovery.md) — found by the row id in its metadata. Null
  // when Stripe holds no such refund, including when the charge itself is
  // unknown to Stripe, which it reports as an invalid request rather than
  // an empty list. Lets a status check settle from Stripe's record instead
  // of guessing whether a lost attempt landed. amountCents is the refund's
  // own amount, for the caller to check against the row's; failureReason
  // is Stripe's reason on a failed refund (an expired card, say), null
  // otherwise.
  findRefundForRow(args: { chargeId: string; refundRowId: string }): Promise<{
    stripeRefundId: string;
    status: StripeRefundStatus;
    amountCents: number;
    failureReason: string | null;
  } | null>;
  createTransfer(args: {
    destinationAccountId: string;
    amountCents: number;
    // The paid order's charge: anchors availability to the original payment
    // and shares its transfer group.
    sourceChargeId: string;
    transferGroup: string;
    // Our payoutTransfers row id, stamped into the transfer's metadata so
    // findTransferForRow can find it after the idempotency key has lapsed.
    transferRowId: string;
    idempotencyKey: string;
  }): Promise<{ stripeTransferId: string }>;
  // The transfer stamped with this row in its transfer group, found by the
  // row id in its metadata, or null when Stripe holds none. Lets the payout
  // settle a row whose earlier request had an unknown outcome from Stripe's
  // record instead of sending again under a key Stripe may have forgotten.
  findTransferForRow(args: {
    transferGroup: string;
    transferRowId: string;
  }): Promise<{
    stripeTransferId: string;
    amountCents: number;
    destinationAccountId: string;
  } | null>;
  constructWebhookEvent(args: {
    payload: string;
    signature: string;
    secret: string;
  }): Promise<StripeWebhookEvent>;
  // Verifies and parses a v2 thin event notification (the account event
  // destination). Thin events carry only ids — the route re-reads the live
  // account rather than trusting any payload snapshot.
  constructAccountEventNotification(args: {
    payload: string;
    signature: string;
    secret: string;
  }): Promise<StripeAccountEventNotification>;
}

export function getStripeGateway(secretKey: string): StripeGateway {
  const stripe = new Stripe(secretKey, {
    apiVersion: STRIPE_API_VERSION,
    httpClient: Stripe.createFetchHttpClient(),
  });

  async function retrieveHold(paymentIntentId: string) {
    return holdFromIntent(
      await stripe.paymentIntents.retrieve(paymentIntentId),
    );
  }

  // Stripe refuses to capture or cancel an intent that already left the held
  // state, which is an answer rather than a failure: read which state it is.
  // One it refuses while the card is still held is worth asking again, and
  // that ends by itself: Stripe cancels an intent whose hold runs out.
  async function settleHold(
    paymentIntentId: string,
    settle: () => Promise<Stripe.PaymentIntent>,
  ) {
    try {
      return holdFromIntent(await settle());
    } catch (error) {
      if (isDefinitiveStripeFailure(error)) {
        const hold = await retrieveHold(paymentIntentId);
        if (hold.state !== "held") return hold;
      }
      throw error;
    }
  }

  return {
    async createRecipientAccount(args) {
      // Recipient-only configuration: the account receives transfers from
      // the platform and never takes payments itself, so requesting
      // payment-acceptance capabilities would only lengthen onboarding.
      const account = await stripe.v2.core.accounts.create(
        {
          display_name: args.displayName,
          contact_email: args.contactEmail,
          // Stripe requires the country up front when a recipient
          // configuration is requested at creation, and it cannot change
          // afterwards. The caller has already checked it against
          // SUPPORTED_STRIPE_COUNTRIES (US only while checkout and transfers
          // are USD-only, see below); hosted onboarding collects everything
          // else.
          identity: { country: args.country },
          dashboard: "express",
          defaults: {
            responsibilities: {
              fees_collector: "application",
              losses_collector: "application",
            },
          },
          configuration: {
            recipient: {
              capabilities: {
                stripe_balance: { stripe_transfers: { requested: true } },
              },
            },
          },
          metadata: { organizationId: args.organizationId },
        },
        // One logical account per organization: a concurrent double-click
        // replays as the same Stripe request instead of minting two accounts.
        { idempotencyKey: `acct:${args.organizationId}` },
      );
      return { stripeAccountId: account.id };
    },

    async createOnboardingLink(args) {
      const link = await stripe.v2.core.accountLinks.create({
        account: args.stripeAccountId,
        use_case: {
          type: "account_onboarding",
          account_onboarding: {
            // Onboarding collects for every configuration on the account —
            // only `recipient` here, so no selection is needed (the API no
            // longer takes one).
            // Collect everything up front so the organizer finishes
            // onboarding in one pass instead of being pulled back for more
            // information after their first payout.
            collection_options: { fields: "eventually_due" },
            return_url: args.returnUrl,
            refresh_url: args.refreshUrl,
          },
        },
      });
      return { url: link.url };
    },

    async retrieveTransfersCapabilityStatus(args) {
      // v2 retrieves return null for configuration unless explicitly included.
      const account = await stripe.v2.core.accounts.retrieve(
        args.stripeAccountId,
        { include: ["configuration.recipient"] },
      );
      return (
        account.configuration?.recipient?.capabilities?.stripe_balance
          ?.stripe_transfers?.status ?? "pending"
      );
    },

    async createDashboardLoginLink(args) {
      const link = await stripe.accounts.createLoginLink(args.stripeAccountId);
      return { url: link.url };
    },

    async createCheckoutSession(args) {
      // Separate charges and transfers: the charge lands on the platform
      // account, tagged with the order's transfer group — nothing moves to
      // the connected account at charge time and no application fee is set
      // (fees are transfer math at payout). Payment-method restriction params
      // are deliberately omitted so Stripe picks dynamic payment methods.
      // The structural spec pins all three omissions.
      const session = await stripe.checkout.sessions.create(
        {
          mode: "payment",
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: "usd",
                unit_amount: args.totalCents,
                product_data: { name: args.productName },
              },
            },
          ],
          payment_intent_data: {
            transfer_group: args.transferGroup,
            ...(args.holdDay !== undefined && {
              capture_method: "manual" as const,
            }),
          },
          success_url: args.successUrl,
          cancel_url: args.cancelUrl,
          metadata: {
            orderId: args.orderId,
            ...(args.holdDay !== undefined && {
              holdDay: String(args.holdDay),
            }),
          },
          client_reference_id: args.orderId,
          integration_identifier: "paper_pairings_entry_kqzvwhtd",
        },
        { idempotencyKey: args.idempotencyKey },
      );
      if (!session.url) {
        throw new Error("Stripe did not return a Checkout URL");
      }
      return { sessionId: session.id, url: session.url };
    },

    async expireCheckoutSession(args) {
      await stripe.checkout.sessions.expire(args.sessionId);
    },

    async retrieveCheckoutSessionStatus(args) {
      const session = await stripe.checkout.sessions.retrieve(args.sessionId);
      // Stripe types the status as an open enum; anything but the two dead
      // states reads as "open", the safe fallback (callers refuse to
      // supersede an open session).
      const status: string = session.status ?? "open";
      return status === "complete" || status === "expired" ? status : "open";
    },

    async retrievePaymentIntentCharge(args) {
      const intent = await stripe.paymentIntents.retrieve(args.paymentIntentId);
      const charge = intent.latest_charge;
      return {
        chargeId: typeof charge === "string" ? charge : (charge?.id ?? null),
      };
    },

    async retrieveHold(args) {
      return await retrieveHold(args.paymentIntentId);
    },

    async captureHold(args) {
      return await settleHold(args.paymentIntentId, () =>
        stripe.paymentIntents.capture(args.paymentIntentId),
      );
    },

    async releaseHold(args) {
      return await settleHold(args.paymentIntentId, () =>
        stripe.paymentIntents.cancel(args.paymentIntentId),
      );
    },

    async retrieveChargeFee(args) {
      // Separate charges live on the platform. Never scope this to a recipient.
      const charge = await stripe.charges.retrieve(
        args.chargeId,
        {
          expand: ["balance_transaction"],
        },
        { maxNetworkRetries: 0, timeout: 10000 },
      );
      return readChargeFee(charge, args, /^(sk|rk)_live_/.test(secretKey));
    },

    async createRefund(args) {
      const refund = await stripe.refunds.create(
        {
          charge: args.chargeId,
          amount: args.amountCents,
          metadata: { refundId: args.refundRowId },
        },
        { idempotencyKey: args.idempotencyKey },
      );
      return {
        stripeRefundId: refund.id,
        status: refundStatusFromStripe(refund.status),
      };
    },

    async findRefundForRow(args) {
      try {
        // Auto-paginates; a charge rarely carries more than a page of
        // refunds, and the loop stops at the first match.
        for await (const refund of stripe.refunds.list({
          charge: args.chargeId,
          limit: 100,
        })) {
          if (refund.metadata?.refundId === args.refundRowId) {
            return {
              stripeRefundId: refund.id,
              status: refundStatusFromStripe(refund.status),
              amountCents: refund.amount,
              failureReason: refund.failure_reason ?? null,
            };
          }
        }
        return null;
      } catch (error) {
        // A charge Stripe has never heard of has no refunds.
        if (
          error instanceof Stripe.errors.StripeInvalidRequestError &&
          error.code === "resource_missing" &&
          error.param === "charge"
        ) {
          return null;
        }
        throw error;
      }
    },

    async createTransfer(args) {
      const transfer = await stripe.transfers.create(
        {
          amount: args.amountCents,
          currency: "usd",
          destination: args.destinationAccountId,
          source_transaction: args.sourceChargeId,
          transfer_group: args.transferGroup,
          metadata: { payoutTransferId: args.transferRowId },
        },
        { idempotencyKey: args.idempotencyKey },
      );
      return { stripeTransferId: transfer.id };
    },

    async findTransferForRow(args) {
      // A transfer group is one order's, so it holds a handful of transfers
      // at most; the loop stops at the first stamped match.
      for await (const transfer of stripe.transfers.list({
        transfer_group: args.transferGroup,
        limit: 100,
      })) {
        if (transfer.metadata?.payoutTransferId === args.transferRowId) {
          return {
            stripeTransferId: transfer.id,
            amountCents: transfer.amount,
            destinationAccountId:
              typeof transfer.destination === "string"
                ? transfer.destination
                : (transfer.destination?.id ?? ""),
          };
        }
      }
      return null;
    },

    async constructWebhookEvent(args) {
      // Signature verification via Web Crypto — the default Convex runtime
      // has SubtleCrypto, so the webhook route needs no Node runtime hop.
      return await stripe.webhooks.constructEventAsync(
        args.payload,
        args.signature,
        args.secret,
        undefined,
        Stripe.createSubtleCryptoProvider(),
      );
    },

    async constructAccountEventNotification(args) {
      const notification = await stripe.parseEventNotificationAsync(
        args.payload,
        args.signature,
        args.secret,
        undefined,
        Stripe.createSubtleCryptoProvider(),
      );
      // Not every notification type in the SDK's union carries a
      // related_object; narrow structurally.
      const related: { id?: unknown } | null =
        "related_object" in notification
          ? (notification.related_object as { id?: unknown } | null)
          : null;
      return {
        type: notification.type,
        stripeAccountId: typeof related?.id === "string" ? related.id : null,
      };
    },
  };
}
