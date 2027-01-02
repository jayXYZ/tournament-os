import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { normalizeEmail } from "../validators";
import { canOperate } from "./access";
import { userByTokenIdentifier } from "./users";
import { eventConventionDetails } from "./conventions";
import {
  admissionOpen,
  registrationForUser,
  registrationOpen,
  takingEntries,
} from "./registrations";
import { userError } from "./errors";
import { recordFact } from "./outbox";
import { mailMode, queueInvitation, recipient } from "./invitationMail";
import { requireOrganizerAccess } from "./tournaments";
import { detailsMarkdown } from "./eventDetails";
import { waitlistState } from "./waitlistState";
import { seatsTaken } from "./seats";

type Invitation = Doc<"personalInvitations">;
type Tournament = Doc<"tournaments">;

// A start fact survives undoing that start. Binding each issue to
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

// Whether the invitation still stands. It can only be used while registration is
// open, so closing it pauses a link and opening it again revives one that
// hasn't expired.
export async function isCurrent(
  ctx: QueryCtx,
  invitation: Invitation,
  tournament: Tournament,
) {
  return (
    invitation.status === "pending" &&
    invitation.ownerId === tournament._id &&
    admissionOpen(tournament) &&
    !tournament.pendingCleanup &&
    invitation.lastStart === (await lastStart(ctx, tournament._id)) &&
    invitation.draftsSeated === tournament.draftsSeated &&
    (await canOperate(ctx, tournament.organizationId))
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
  const tournament = await ctx.db.get("tournaments", invitation.ownerId);
  if (!tournament || tournament.pendingCleanup) return null;
  return { invitation, tournament, tokenIdentifier: identity.tokenIdentifier };
}

// This subscription invalidates the web view, never authorizes it. Only
// an existing entry independently entitled to the page can get its code.
// The opaque revision updates the preview when registration settings change.
export async function invitationState(ctx: QueryCtx, reference: string) {
  const match = await matchingInvitation(ctx, reference);
  if (!match) return null;
  const { invitation, tournament, tokenIdentifier } = match;
  const viewer = await userByTokenIdentifier(ctx, tokenIdentifier);
  const entry =
    viewer && tournament.lifecycle !== "setup"
      ? await registrationForUser(ctx, tournament._id, viewer._id)
      : null;
  // A cancelled entrant can still accept a new invitation. Subscribe to
  // its stored state here. The preview and admission mutations also check
  // the deadline, including while the scheduled expiry is delayed.
  const current =
    registrationOpen(tournament) &&
    (await isCurrent(ctx, invitation, tournament));
  if (entry && (entry.entryStatus !== "cancelled" || !current))
    return { kind: "entry" as const, publicCode: tournament.publicCode };
  if (!current) return null;
  const { convention, badgeGate } = await eventConventionDetails(
    ctx,
    tournament,
    viewer,
    "viewer",
  );
  // Keep the form mounted when another player takes a seat or a warning
  // changes. Reset private answers when the recipient, link, admission
  // rules or parent access change. Neither digest grants preview access.
  const scope = [
    reference,
    invitation._id,
    invitation.version,
    // A verified account can open the link before its user row exists.
    tokenIdentifier,
    tournament._id,
    tournament.registrationRequiresApproval,
    tournament.registrationFields,
    await detailsMarkdown(ctx, tournament._id),
    tournament.entryFeeCents,
    tournament.automaticWaitlist,
    tournament.inviteOnly,
    entry?.admissionRevision,
    badgeGate,
    convention?.publicCode,
  ];
  const { openOffers, lastTicket } = await waitlistState(ctx, tournament);
  const [formRevision, revision] = await Promise.all([
    digestRevision(scope),
    digestRevision([
      ...scope,
      viewer?._id,
      tournament.updatedAt,
      tournament.playerCapacity,
      await seatsTaken(ctx, tournament._id),
      openOffers,
      lastTicket,
      convention?.name,
      convention?.scheduleWarning,
    ]),
  ]);
  return { kind: "check" as const, formRevision, revision };
}

async function digestRevision(parts: unknown[]) {
  const bytes = new TextEncoder().encode(JSON.stringify(parts));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
}

// Use a read-only mutation for the private snapshot, so a delayed expiry
// job cannot extend access and no cached query relies on wall-clock time.
export async function resolvePersonal(ctx: MutationCtx, reference: string) {
  const match = await matchingInvitation(ctx, reference);
  if (
    !match ||
    match.invitation.expiresAt <= Date.now() ||
    !takingEntries(match.tournament) ||
    !(await isCurrent(ctx, match.invitation, match.tournament))
  )
    return null;
  return { invitation: match.invitation, tournament: match.tournament };
}

export async function requirePersonal(
  ctx: MutationCtx,
  tournament: Tournament,
  reference: string,
) {
  const match = await resolvePersonal(ctx, reference);
  if (match?.tournament._id !== tournament._id)
    throw userError(
      "This invitation is unavailable. Check your account or ask for a new link.",
    );
  return match.invitation;
}

// Called only on successful submission, in the entry transaction. A link
// stays useful for re-entry but cannot be accepted by a second account.
export async function acceptPersonal(
  ctx: MutationCtx,
  invitation: Invitation | undefined,
  userId: Id<"users">,
) {
  if (!invitation) return;
  if (invitation.acceptedBy && invitation.acceptedBy !== userId)
    throw userError("This invitation was already accepted.");
  if (!invitation.acceptedAt)
    await ctx.db.patch("personalInvitations", invitation._id, {
      acceptedAt: Date.now(),
      acceptedBy: userId,
    });
}

async function issue(
  ctx: MutationCtx,
  tournament: Tournament,
  email: string,
  prior: Invitation | null,
  operation: "issue" | "resend" | "replace",
  names?: { listName?: string; inviteeName?: string },
) {
  if (!takingEntries(tournament))
    throw userError("Open registration before sending invitations.");
  if (mailMode() === "off")
    throw userError(
      tournament.inviteOnly
        ? "Invitation email is not enabled. Save a draft until delivery is available."
        : "Invitation email is not enabled. Share the tournament’s join link instead.",
    );
  const ownerId = tournament._id;
  const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;
  const version = (prior?.version ?? 0) + 1;
  const fields = {
    ...(operation === "resend"
      ? {}
      : { ...names, acceptedAt: undefined, acceptedBy: undefined }),
    ownerId,
    email,
    version,
    expiresAt,
    status: "pending" as const,
    reference: crypto.randomUUID(),
    lastStart: await lastStart(ctx, ownerId),
    draftsSeated: tournament.draftsSeated,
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
  await ctx.db.patch("personalInvitations", id, { ...fields, deliveryId });
  await ctx.scheduler.runAt(expiresAt, internal.personalInvitations.expire, {
    id,
    version,
  });
}

export async function invitePlayer(
  ctx: MutationCtx,
  tournamentId: Tournament["_id"],
  address: string,
  options: { listName?: string; inviteeName?: string; draft?: boolean } = {},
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

  const listName = options.listName?.trim() || undefined;
  const inviteeName = options.inviteeName?.trim() || undefined;
  if ((listName?.length ?? 0) > 80 || (inviteeName?.length ?? 0) > 80)
    throw userError("Use up to 80 characters per name.");
  if (prior?.status === "draft")
    throw userError(
      "Already on the invitation list. Send or remove the saved invitation.",
    );
  if (options.draft) {
    if (!listName || !admissionOpen(tournament))
      throw userError("Enter a list name before the event starts.");
    const row = {
      ownerId: tournamentId,
      email,
      inviteeName,
      listName,
      version: (prior?.version ?? 0) + 1,
      reference: crypto.randomUUID(),
      status: "draft" as const,
      expiresAt: 0,
    };
    if (prior) await ctx.db.replace("personalInvitations", prior._id, row);
    else await ctx.db.insert("personalInvitations", row);
    return;
  }
  await issue(ctx, tournament, email, prior, prior ? "replace" : "issue", {
    listName,
    inviteeName,
  });
}

export async function changeInvitation(
  ctx: MutationCtx,
  id: Invitation["_id"],
  version: number,
  action: "send" | "resend" | "revoke",
) {
  const invitation = await ctx.db.get("personalInvitations", id);
  if (!invitation) throw userError("Invitation unavailable.");
  const { tournament } = await requireOrganizerAccess(ctx, invitation.ownerId);
  if (
    invitation.status === "draft" &&
    invitation.version === version &&
    action !== "resend"
  ) {
    if (action === "revoke") await ctx.db.delete("personalInvitations", id);
    else
      await issue(ctx, tournament, invitation.email, invitation, "issue", {
        listName: invitation.listName,
        inviteeName: invitation.inviteeName,
      });
    return;
  }
  if (action === "send") throw userError("This invitation has changed.");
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
    await ctx.db.patch("personalInvitations", id, { status: "revoked" });
  }
}
