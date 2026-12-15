import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { normalizeEmail } from "../validators";
import { currentUserOrNull } from "./access";
import { eventConventionDetails } from "./conventions";
import { registrationForUser } from "./registrations";
import { userError } from "./errors";
import { recordFact } from "./outbox";
import { mailMode, queueInvitation, recipient } from "./invitationMail";
import { requireOrganizerAccess } from "./tournaments";

type Invitation = Doc<"personalInvitations">;
type Tournament = Doc<"tournaments">;

// A start fact survives a rewind to registration. Binding each issue to
// that boundary closes every link at once without a tournament-wide scan.
export async function lastStart(ctx: QueryCtx, ownerId: Id<"tournaments">) {
  return (
    await ctx.db
      .query("domainEvents")
      .withIndex("by_stream_and_fact_kind", (q) =>
        q.eq("stream", ownerId).eq("fact.kind", "tournament_started"),
      )
      .order("desc")
      .first()
  )?._id;
}

export async function isCurrent(
  ctx: QueryCtx,
  invitation: Invitation,
  tournament: Tournament,
) {
  return (
    invitation.status === "pending" &&
    invitation.ownerId === tournament._id &&
    tournament.lifecycle === "registration" &&
    !tournament.pendingCleanup &&
    invitation.lastStart === (await lastStart(ctx, tournament._id)) &&
    (await ctx.db.get(tournament.organizationId))?.status === "active"
  );
}

async function matchingInvitation(ctx: QueryCtx, reference: string) {
  const identity = await ctx.auth.getUserIdentity();
  if (
    !identity?.email ||
    identity.emailVerified !== true ||
    reference.length !== 36
  )
    return null;
  const invitation = await ctx.db
    .query("personalInvitations")
    .withIndex("by_reference", (q) => q.eq("reference", reference))
    .unique();
  if (!invitation || invitation.email !== normalizeEmail(identity.email))
    return null;
  const tournament = await ctx.db.get(invitation.ownerId);
  if (!tournament || tournament.pendingCleanup) return null;
  return { invitation, tournament };
}

// This subscription invalidates the web view, never authorizes it. Only
// an existing entry independently entitled to the page can get its code.
// The opaque revision updates the preview when registration settings change.
export async function invitationState(ctx: QueryCtx, reference: string) {
  const match = await matchingInvitation(ctx, reference);
  if (!match) return null;
  const { invitation, tournament } = match;
  const viewer = await currentUserOrNull(ctx);
  if (
    viewer &&
    tournament.lifecycle !== "setup" &&
    (await registrationForUser(ctx, tournament._id, viewer._id))
  )
    return { kind: "entry" as const, publicCode: tournament.publicCode };
  if (!(await isCurrent(ctx, invitation, tournament))) return null;
  const bytes = new TextEncoder().encode(
    JSON.stringify([
      reference,
      viewer?._id,
      tournament.updatedAt,
      tournament.confirmedRegistrationCount,
      await eventConventionDetails(ctx, tournament, viewer),
    ]),
  );
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return {
    kind: "check" as const,
    revision: btoa(String.fromCharCode(...new Uint8Array(digest))),
  };
}

// Use a read-only mutation for the private snapshot, so a delayed expiry
// job cannot extend access and no cached query relies on wall-clock time.
export async function resolvePersonal(ctx: MutationCtx, reference: string) {
  const match = await matchingInvitation(ctx, reference);
  if (
    !match ||
    match.invitation.expiresAt <= Date.now() ||
    !(await isCurrent(ctx, match.invitation, match.tournament))
  )
    return null;
  return match;
}

export async function requirePersonal(
  ctx: MutationCtx,
  tournament: Tournament,
  reference: string,
) {
  if (
    (await resolvePersonal(ctx, reference))?.tournament._id !== tournament._id
  )
    throw userError(
      "This invitation is unavailable. Check your account or ask for a new link.",
    );
}

async function issue(
  ctx: MutationCtx,
  tournament: Tournament,
  email: string,
  prior: Invitation | null,
  operation: "issue" | "resend" | "replace",
) {
  if (tournament.lifecycle !== "registration")
    throw userError("Registration is closed.");
  if (mailMode() === "off")
    throw userError(
      "Invitation email is not enabled. Share the tournament’s join link instead.",
    );
  const ownerId = tournament._id;
  const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;
  const version = (prior?.version ?? 0) + 1;
  const fields = {
    ownerId,
    email,
    version,
    expiresAt,
    status: "pending" as const,
    reference: crypto.randomUUID(),
    lastStart: await lastStart(ctx, ownerId),
  };
  const id = prior?._id ?? (await ctx.db.insert("personalInvitations", fields));
  const deliveryId = await queueInvitation(
    ctx,
    tournament,
    id,
    email,
    operation,
    expiresAt,
  );
  await ctx.db.patch(id, { ...fields, deliveryId });
  await ctx.scheduler.runAt(expiresAt, internal.personalInvitations.expire, {
    id,
    version,
  });
}

export async function invitePlayer(
  ctx: MutationCtx,
  tournamentId: Tournament["_id"],
  address: string,
) {
  const { tournament } = await requireOrganizerAccess(ctx, tournamentId);
  const email = recipient(address);
  const prior = await ctx.db
    .query("personalInvitations")
    .withIndex("by_ownerId_and_email", (q) =>
      q.eq("ownerId", tournamentId).eq("email", email),
    )
    .unique();
  if (
    prior &&
    prior.expiresAt > Date.now() &&
    (await isCurrent(ctx, prior, tournament))
  )
    throw userError("Invitation pending. Choose Resend to replace the link.");
  await issue(ctx, tournament, email, prior, prior ? "replace" : "issue");
}

export async function changeInvitation(
  ctx: MutationCtx,
  id: Invitation["_id"],
  version: number,
  action: "resend" | "revoke",
) {
  const invitation = await ctx.db.get(id);
  if (!invitation) throw userError("Invitation unavailable.");
  const { tournament } = await requireOrganizerAccess(ctx, invitation.ownerId);
  if (
    invitation.version !== version ||
    invitation.expiresAt <= Date.now() ||
    !(await isCurrent(ctx, invitation, tournament))
  )
    throw userError("This invitation has changed or expired.");
  if (action === "resend")
    await issue(ctx, tournament, invitation.email, invitation, "resend");
  else {
    await recordFact(ctx, tournament._id, {
      kind: "invitation_revoked",
      invitationId: id,
    });
    await ctx.db.patch(id, { status: "revoked" });
  }
}
