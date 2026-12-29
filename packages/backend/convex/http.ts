import { httpRouter } from "convex/server";

import { webhook as invitationReceipt } from "./invitationEmail";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { getStripeGateway } from "./stripe/client";
import {
  requireStripeAccountWebhookSecret,
  requireStripeSecretKey,
  requireStripeWebhookSecret,
} from "./stripe/config";

const http = httpRouter();
http.route({
  path: "/invitations/receipts",
  method: "POST",
  handler: invitationReceipt,
});

// Stripe webhook endpoint (served on the deployment's .convex.site domain).
// Fulfillment happens ONLY here — success pages just watch the order — so
// every payment outcome lands exactly once, however the player's browser
// behaved. The signature is verified before anything else; a handler throw
// becomes a 500 so Stripe retries, which the processed-event table makes
// safe.
http.route({
  path: "/stripe/events",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const signature = request.headers.get("stripe-signature");
    if (!signature) {
      return new Response("Missing signature", { status: 400 });
    }
    const payload = await request.text();
    const gateway = getStripeGateway(requireStripeSecretKey());

    let event;
    try {
      event = await gateway.constructWebhookEvent({
        payload,
        signature,
        secret: requireStripeWebhookSecret(),
      });
    } catch {
      return new Response("Invalid signature", { status: 400 });
    }

    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded": {
        const session = event.data.object;
        const holds = session.metadata?.hold === "true";
        // Delayed-notification methods complete the session while unpaid;
        // the async_payment_succeeded/failed event that follows settles it.
        // A card hold is unpaid too, and its PaymentIntent tells them apart.
        if (session.payment_status === "unpaid" && !holds) {
          break;
        }
        const orderId = session.metadata?.orderId;
        if (!orderId) {
          break;
        }
        const stripePaymentIntentId =
          typeof session.payment_intent === "string"
            ? session.payment_intent
            : (session.payment_intent?.id ?? null);
        if (holds) {
          const hold = stripePaymentIntentId
            ? await gateway.retrieveHold({
                paymentIntentId: stripePaymentIntentId,
              })
            : { state: "released" as const, chargeId: null };
          let { state } = hold;
          const completed = {
            stripeEventId: event.id,
            orderId,
            sessionId: session.id,
          };
          if (state === "released")
            await ctx.runMutation(
              internal.payments.webhooks.handleCheckoutHoldLost,
              completed,
            );
          else
            await ctx.runMutation(
              internal.payments.webhooks.handleCheckoutCompleted,
              {
                ...completed,
                stripePaymentIntentId,
                stripeChargeId: hold.chargeId,
                held: state === "held",
              },
            );
          // Only now can payment_intent.canceled find the order, so one that
          // arrived earlier was missed. Asking again catches it.
          if (state === "held" && stripePaymentIntentId)
            ({ state } = await gateway.retrieveHold({
              paymentIntentId: stripePaymentIntentId,
            }));
          if (state === "released" && stripePaymentIntentId)
            await ctx.runMutation(internal.payments.holds.recordLapse, {
              paymentIntentId: stripePaymentIntentId,
            });
          break;
        }
        // The one Stripe read fulfillment needs: the charge that will anchor
        // refunds and the payout transfer.
        const stripeChargeId = stripePaymentIntentId
          ? (
              await gateway.retrievePaymentIntentCharge({
                paymentIntentId: stripePaymentIntentId,
              })
            ).chargeId
          : null;
        await ctx.runMutation(
          internal.payments.webhooks.handleCheckoutCompleted,
          {
            stripeEventId: event.id,
            orderId,
            sessionId: session.id,
            stripePaymentIntentId,
            stripeChargeId,
          },
        );
        break;
      }
      case "checkout.session.expired": {
        const session = event.data.object;
        const orderId = session.metadata?.orderId;
        if (!orderId) {
          break;
        }
        await ctx.runMutation(
          internal.payments.webhooks.handleCheckoutExpired,
          {
            stripeEventId: event.id,
            orderId,
            sessionId: session.id,
          },
        );
        break;
      }
      case "checkout.session.async_payment_failed": {
        const session = event.data.object;
        const orderId = session.metadata?.orderId;
        if (!orderId) {
          break;
        }
        await ctx.runMutation(
          internal.payments.webhooks.handleAsyncPaymentFailed,
          {
            stripeEventId: event.id,
            orderId,
            sessionId: session.id,
          },
        );
        break;
      }
      case "payment_intent.canceled": {
        // Expired sessions cancel ordinary PaymentIntents too; only a hold
        // has anything to give up.
        const intent = event.data.object;
        if (intent.capture_method === "manual") {
          await ctx.runMutation(
            internal.payments.webhooks.handlePaymentIntentCanceled,
            { stripeEventId: event.id, stripePaymentIntentId: intent.id },
          );
        }
        break;
      }
      case "charge.dispute.created": {
        const dispute = event.data.object;
        const chargeId =
          typeof dispute.charge === "string"
            ? dispute.charge
            : dispute.charge.id;
        await ctx.runMutation(internal.payments.webhooks.handleDisputeCreated, {
          stripeEventId: event.id,
          stripeChargeId: chargeId,
          stripePaymentIntentId:
            typeof dispute.payment_intent === "string"
              ? dispute.payment_intent
              : dispute.payment_intent?.id,
        });
        break;
      }
      case "refund.created":
      case "refund.updated":
      case "refund.failed": {
        // Reconciliation backstop for the refund executor (see
        // payments/refunds.ts): recovers a result write the executor lost.
        // All three lifecycle events are needed. A refund that succeeds on
        // creation (most card refunds) gets refund.created and, its status
        // never changing, no refund.updated to count on; the handler reads
        // the refund's status, not the event's name, so the three are
        // routed alike.
        const refund = event.data.object;
        await ctx.runMutation(internal.payments.refunds.handleRefundEvent, {
          stripeEventId: event.id,
          eventType: event.type,
          stripeRefundId: refund.id,
          stripeChargeId:
            typeof refund.charge === "string"
              ? refund.charge
              : (refund.charge?.id ?? null),
          refundStatus: refund.status ?? "unknown",
          refundRowId: refund.metadata?.refundId ?? null,
          amountCents: refund.amount,
          failureReason: refund.failure_reason ?? undefined,
        });
        break;
      }
      default:
        // Unsubscribed event types are acknowledged, not errors.
        break;
    }

    return new Response(null, { status: 200 });
  }),
});

// Connected-account status, pushed by Stripe. v2 Accounts emit thin events
// from their own event destination (separate signing secret), so this is a
// second route rather than more cases above. Subscribed types:
// `v2.core.account[configuration.recipient].capability_status_updated` and
// `v2.core.account[requirements].updated`. A thin event carries only ids, so
// the handler re-reads the live transfers capability and overwrites the
// snapshot — naturally idempotent, no processed-event bookkeeping needed.
// Overlapping deliveries (or a delivery racing the manual refresh) can commit
// in reverse order of their reads, so each write carries the time its read
// began and the model-layer freshness guard drops the older one. The
// snapshot only drives UI and the entry-fee gate; the payout re-checks live.
http.route({
  path: "/stripe/account-events",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const signature = request.headers.get("stripe-signature");
    if (!signature) {
      return new Response("Missing signature", { status: 400 });
    }
    const payload = await request.text();
    const gateway = getStripeGateway(requireStripeSecretKey());

    let notification;
    try {
      notification = await gateway.constructAccountEventNotification({
        payload,
        signature,
        secret: requireStripeAccountWebhookSecret(),
      });
    } catch {
      return new Response("Invalid signature", { status: 400 });
    }

    if (
      notification.type.startsWith("v2.core.account") &&
      notification.stripeAccountId
    ) {
      const observedAt = Date.now();
      const status = await gateway.retrieveTransfersCapabilityStatus({
        stripeAccountId: notification.stripeAccountId,
      });
      await ctx.runMutation(
        internal.payments.connect.recordStripeAccountStatusByAccountId,
        {
          stripeAccountId: notification.stripeAccountId,
          transfersCapabilityStatus: status,
          observedAt,
        },
      );
    }

    return new Response(null, { status: 200 });
  }),
});

export default http;
