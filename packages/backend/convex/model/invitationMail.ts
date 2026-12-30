import { v, type Infer } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { env, type MutationCtx, type QueryCtx } from "../_generated/server";
import { limitInvitationRecipient } from "../rateLimits";
import { normalizeEmail } from "../validators";
import { isOperating } from "./access";
import { userError } from "./errors";
import { requireApproved } from "./organizationReview";
import { recordFact } from "./outbox";
import { isPaidEvent } from "./payments";
import { isCurrent } from "./personalInvitations";

export function recipient(raw: string) {
  const address = normalizeEmail(raw);
  // One mailbox, no display names, address lists or header syntax.
  if (
    address.length > 254 ||
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(
      address,
    )
  )
    throw userError("Enter a valid email address");
  return address;
}

export const mailStatus = v.union(
  v.literal("disabled"),
  v.literal("queued"),
  v.literal("accepted"),
  v.literal("failed"),
  v.literal("uncertain"),
  v.literal("unsent"),
  v.literal("captured"),
);
export async function deliveryStatus(
  ctx: QueryCtx,
  id?: Id<"deliveries">,
): Promise<Infer<typeof mailStatus>> {
  const d = id && (await ctx.db.get("deliveries", id));
  if (!d || d.channel !== "email")
    return mailMode() === "off" ? "disabled" : "unsent";
  if (
    d.confirmation === "undeliverable" ||
    d.state === "failed" ||
    d.state === "suppressed"
  )
    return "failed";
  if (d.state === "parked") return "uncertain";
  if (d.state === "accepted")
    return d.mode === "capture" ? "captured" : "accepted";
  return "queued";
}

export function mailMode() {
  return env.INVITATION_MAIL_MODE === "capture"
    ? "capture"
    : env.INVITATION_MAIL_MODE === "resend"
      ? "resend"
      : "off";
}

export async function queueInvitation(
  ctx: MutationCtx,
  owner: Doc<"organizations"> | Doc<"tournaments">,
  invitationId: Id<"organizationInvitations"> | Id<"personalInvitations">,
  email: string,
  operation: "issue" | "resend" | "replace",
  expiresAt = Date.now() + 24 * 60 * 60 * 1000,
) {
  const ownerId = owner._id;
  const organization =
    "organizationId" in owner
      ? await ctx.db.get("organizations", owner.organizationId)
      : owner;
  if (!organization) throw new Error("Organization not found");
  // Checked in every mail mode, so enabling email never widens who can invite.
  requireApproved(organization, "send invitations");
  // One recipient, so the single delivery can commit with its fact.
  const eventId = await recordFact(ctx, ownerId, {
    kind: "invitation_requested",
    operation,
    invitationId,
  });
  if (!eventId) throw new Error("Missing invitation event");
  const mode = mailMode();
  if (mode === "off") return;
  await limitInvitationRecipient(ctx, organization._id, email);
  const id = await ctx.db.insert("deliveries", {
    ownerId,
    eventId,
    channel: "email",
    mode,
    expiresAt,
    state: "ready",
    attempt: 0,
    handoffs: 0,
    dueAt: Date.now(),
  });
  await ctx.scheduler.runAfter(0, internal.outbox.pump, { channel: "email" });
  return id;
}

export const emailRequest = v.object({
  key: v.id("deliveries"),
  to: v.string(),
  subject: v.string(),
  text: v.string(),
  html: v.string(),
  mode: v.union(v.literal("capture"), v.literal("resend")),
});

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function template(
  subject: string,
  body: string,
  label: string,
  url: string,
) {
  return {
    subject,
    text: body + "\n\n" + label + ": " + url,
    html:
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>' +
      escapeHtml(subject) +
      "</title></head><body><p>" +
      escapeHtml(body) +
      '</p><p><a href="' +
      escapeHtml(url) +
      '">' +
      label +
      "</a></p></body></html>",
  };
}

export async function suppressed(ctx: QueryCtx, email: string) {
  return await ctx.db
    .query("invitationSuppressions")
    .withIndex("by_email", (q) => q.eq("email", email))
    .unique();
}

export async function invitationFor(
  ctx: QueryCtx,
  eventId: Id<"domainEvents">,
) {
  const event = await ctx.db.get("domainEvents", eventId);
  if (event?.fact.kind !== "invitation_requested") return null;
  const { invitationId } = event.fact;
  const personal = ctx.db.normalizeId("personalInvitations", invitationId);
  return personal
    ? await ctx.db.get("personalInvitations", personal)
    : await ctx.db.get(
        "organizationInvitations",
        invitationId as Id<"organizationInvitations">,
      );
}

export async function checkMail(
  ctx: MutationCtx,
  d: Extract<Doc<"deliveries">, { channel: "email" }>,
): Promise<
  Omit<Infer<typeof emailRequest>, "key"> | "access" | "destination" | "expired"
> {
  if (Date.now() >= d.expiresAt) return "expired";
  const row = await invitationFor(ctx, d.eventId);
  if (!row || row.deliveryId !== d._id || row.status !== "pending")
    return "access";
  const to = row.email;
  const mode = d.mode;
  const origin = env.WEB_APP_ORIGIN?.replace(/\/+$/, "");
  if (
    mode !== mailMode() ||
    !origin ||
    !/^https:\/\/[^/?#@\s]+$/.test(origin) ||
    (await suppressed(ctx, to))
  )
    return "destination";
  if ("organizationId" in row) {
    const org = await ctx.db.get("organizations", row.organizationId);
    if (
      !isOperating(org) ||
      org._id !== d.ownerId ||
      org.invitationEpoch !== row.invitationEpoch
    )
      return "access";
    const role = row.role === "admin" ? "Admin" : "Staff";
    return {
      to,
      mode,
      ...template(
        "Staff invitation to Paper Pairings",
        org.name +
          " invited you to join as " +
          role +
          ". Sign in with this verified email address to join the organization.",
        "Sign in",
        origin + "/admin",
      ),
    };
  }
  const tournament = await ctx.db.get("tournaments", row.ownerId);
  if (
    !tournament ||
    tournament._id !== d.ownerId ||
    !row.reference ||
    row.expiresAt <= Date.now() ||
    !(await isCurrent(ctx, row, tournament))
  )
    return "access";
  const body = [
    "You're invited to " +
      tournament.name +
      ". Sign in with this verified email address to register. This link does not reserve a seat.",
    tournament.automaticWaitlist
      ? "At capacity, approved entries wait in order. Check your status on the event page. No automatic email follows."
      : "",
    tournament.registrationRequiresApproval
      ? "Organizer approval is required."
      : "",
    isPaidEvent(tournament)
      ? "An entry fee applies unless your badge covers it."
      : "",
    "The link expires on " +
      new Date(row.expiresAt).toUTCString() +
      " or when registration closes, whichever comes first.",
  ]
    .filter(Boolean)
    .join(" ");
  return {
    to,
    mode,
    ...template(
      "Tournament invitation on Paper Pairings",
      body,
      "View tournament",
      origin + "/invitation#" + row.reference,
    ),
  };
}
