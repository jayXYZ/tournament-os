import { v, type Infer } from "convex/values";
import { Webhook } from "standardwebhooks";
import { internal } from "./_generated/api";
import { env, httpAction, internalMutation } from "./_generated/server";
import type { outcome } from "./outboxValues";
import { currentAttempt, reconcile } from "./model/delivery";
import {
  invitationFor,
  suppressed,
  type emailRequest,
} from "./model/invitationMail";

type Result = {
  response: Infer<typeof outcome>;
  retryAfterMs?: number;
  providerRef?: string;
};

export async function sendEmail(
  request: Infer<typeof emailRequest>,
  attempt: number,
): Promise<Result> {
  if (request.mode === "capture") return { response: "accepted" };
  const { RESEND_API_KEY, INVITATION_MAIL_FROM, RESEND_WEBHOOK_SECRET } = env;
  if (!RESEND_API_KEY || !INVITATION_MAIL_FROM || !RESEND_WEBHOOK_SECRET)
    return { response: "permanent" };
  const { key, to, subject, text, html } = request;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const result = await fetch("https://api.resend.com/emails", {
      method: "POST",
      redirect: "error",
      signal: controller.signal,
      headers: {
        Authorization: "Bearer " + RESEND_API_KEY,
        "Content-Type": "application/json",
        // A fresh attempt follows only a definite refusal. The tag changes
        // with it, so key the exact provider request to this attempt.
        "Idempotency-Key": "invitation/" + key + "/" + attempt,
      },
      body: JSON.stringify({
        from: INVITATION_MAIL_FROM,
        to: [to],
        subject,
        text,
        html,
        tags: [
          { name: "invitation", value: key },
          { name: "attempt", value: String(attempt) },
        ],
      }),
    });
    if (result.status === 429) {
      const delay = Number(result.headers.get("Retry-After"));
      return {
        response: "temporary",
        retryAfterMs: Number.isFinite(delay) && delay > 0 ? delay * 1000 : 0,
      };
    }
    if (!result.ok)
      return {
        response:
          result.status >= 500 || result.status === 408 || result.status === 409
            ? "uncertain"
            : "permanent",
      };
    const json: unknown = await result.json();
    if (isObject(json) && typeof json.id === "string" && json.id)
      return { response: "accepted", providerRef: json.id };
  } catch {
    // Network errors and unreadable success responses can follow acceptance.
    // Never log provider payloads or retry a possibly accepted message.
  } finally {
    clearTimeout(timer);
  }
  return { response: "uncertain" };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function receiptTag(tags: Record<string, unknown>, name: string): unknown {
  if (!Array.isArray(tags)) return tags[name];
  const tag: unknown = tags.find(
    (item) => isObject(item) && item.name === name,
  );
  return isObject(tag) ? tag.value : undefined;
}

export const webhook = httpAction(async (ctx, request) => {
  const secret = env.RESEND_WEBHOOK_SECRET;
  if (!secret) return new Response(null, { status: 503 });
  let event: unknown;
  try {
    event = new Webhook(secret).verify(await request.text(), {
      "webhook-id": request.headers.get("svix-id") ?? "",
      "webhook-timestamp": request.headers.get("svix-timestamp") ?? "",
      "webhook-signature": request.headers.get("svix-signature") ?? "",
    });
  } catch {
    return new Response(null, { status: 400 });
  }
  if (isObject(event) && isObject(event.data) && isObject(event.data.tags)) {
    const { tags, bounce, email_id } = event.data;
    const key = receiptTag(tags, "invitation");
    const attempt = Number(receiptTag(tags, "attempt"));
    if (
      typeof key === "string" &&
      Number.isSafeInteger(attempt) &&
      typeof email_id === "string" &&
      (event.type === "email.delivered" ||
        event.type === "email.bounced" ||
        event.type === "email.failed" ||
        event.type === "email.suppressed" ||
        event.type === "email.complained")
    ) {
      await ctx.runMutation(internal.invitationEmail.receipt, {
        key,
        attempt,
        providerRef: email_id,
        delivered:
          event.type === "email.delivered" || event.type === "email.complained",
        permanent:
          event.type === "email.complained" ||
          event.type === "email.suppressed" ||
          (event.type === "email.bounced" &&
            isObject(bounce) &&
            bounce.type === "Permanent"),
      });
    }
  }
  return new Response(null, { status: 204 });
});

export const receipt = internalMutation({
  args: {
    key: v.string(),
    attempt: v.number(),
    providerRef: v.string(),
    delivered: v.boolean(),
    permanent: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("deliveries", args.key);
    const d = id && (await ctx.db.get("deliveries", id));
    if (
      !d ||
      d.channel !== "email" ||
      d.mode !== "resend" ||
      d.attempt !== args.attempt
    )
      return;
    const attempt = await currentAttempt(ctx, d);
    if (
      attempt?.handoffAt === undefined ||
      (attempt.providerRef && attempt.providerRef !== args.providerRef)
    )
      return;
    if (args.permanent) {
      const invitation = await invitationFor(ctx, d.eventId);
      if (invitation && !(await suppressed(ctx, invitation.email)))
        await ctx.db.insert("invitationSuppressions", {
          email: invitation.email,
        });
    }
    await reconcile(
      ctx,
      d._id,
      d.attempt,
      args.delivered ? "confirmed" : "undeliverable",
      { providerRef: args.providerRef },
    );
  },
});
