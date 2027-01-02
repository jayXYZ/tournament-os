import type { UserIdentity } from "convex/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { requireIdentity } from "../auth";
import { isOperating } from "./access";
import { userError } from "./errors";
import { claimGuestParticipants } from "./participants";
import { nextPublicCode } from "./publicCodes";
import {
  registrationNameStamp,
  syncRegistrationNameStamps,
} from "./registrations";
import { normalizeEmail, presentText } from "../validators";
import {
  type PlayerNames,
  type PlayerNamesDraft,
  isEmailShaped,
  listedName,
  parsePlayerNames,
  usernameKey,
} from "@paper-pairings/shared/player-name";

export const USER_PUBLIC_CODE_COUNTER_KEY = "userPublicCode";
// Player codes are purely cosmetic and namespaced by their own route/table, so
// they start at 1 (no offset to hide the user count).
export const FIRST_USER_PUBLIC_CODE = 1;

export async function nextUserPublicCode(ctx: MutationCtx, now = Date.now()) {
  return await nextPublicCode(
    ctx,
    USER_PUBLIC_CODE_COUNTER_KEY,
    FIRST_USER_PUBLIC_CODE,
    now,
  );
}

export type UserIdentityFields = {
  tokenIdentifier: string;
  email?: string;
  emailVerified?: boolean;
  name?: string;
  avatarUrl?: string;
  // Set only while the player is saving them (savePlayerNames).
  playerNames?: PlayerNames;
};

// Guest Claim accepts a missing verification flag but never an explicit
// false. Personal invitations separately require an explicit true.
export function claimEmail(
  identity: Pick<UserIdentityFields, "email" | "emailVerified"> | null,
) {
  if (identity?.emailVerified === false) return undefined;
  const email = presentText(identity?.email);
  return email === undefined ? undefined : normalizeEmail(email);
}

// The provider's name, if it can list a player. One shaped like an email
// address counts as none, because other players would see it.
export function usableProviderName(name: string | undefined) {
  const present = presentText(name);
  return present === undefined || isEmailShaped(present) ? undefined : present;
}

// How many accounts an email lookup reads: two, so a duplicate is seen
// rather than silently resolved.
const ACCOUNTS_PER_EMAIL_BOUND = 2;

// The account holding a verified email, by its normalized form (the stored
// spelling — see upsertUser). Stored emails are a cache refreshed only when
// their account signs in, so the provider's one-account-per-email rule does
// not carry over on its own: upsertUser releases an address from every
// other row when an account signs in holding it (releaseEmailFromOtherUsers).
// Should two rows still share one, the owner is ambiguous and this returns
// null rather than guess — a caller handing out a registration must not give
// it to whoever held the address first.
export async function userByEmail(
  ctx: QueryCtx,
  email: string,
): Promise<Doc<"users"> | null> {
  const holders = await usersHoldingEmail(ctx, email);
  return holders.length === 1 ? holders[0] : null;
}

// Every account whose stored email still carries the address, up to the
// bound: one is its owner (userByEmail); more than one is the ambiguous
// state a caller may need to refuse on rather than resolve.
export async function usersHoldingEmail(
  ctx: QueryCtx,
  email: string,
): Promise<Doc<"users">[]> {
  return await ctx.db
    .query("users")
    .withIndex("by_email", (q) => q.eq("email", normalizeEmail(email)))
    .take(ACCOUNTS_PER_EMAIL_BOUND);
}

// Stale holders of one address released per sign-in. Each sign-in releases
// every other holder, so more than one stale row is already unusual.
const RELEASED_EMAIL_HOLDERS_BOUND = 8;

// An account signing in with a verified email owns it now, so any other row
// still carrying it holds a stale copy: its account moved to another address
// at the provider without signing in here since. Clearing it keeps by_email
// a point lookup for userByEmail. The released account's registrations are
// untouched: an account's rows are labelled by its name, never its email,
// and it picks up its current email at its own next sign-in.
async function releaseEmailFromOtherUsers(
  ctx: MutationCtx,
  args: { userId: Id<"users">; email: string; now: number },
) {
  const holders = await ctx.db
    .query("users")
    .withIndex("by_email", (q) => q.eq("email", args.email))
    .take(RELEASED_EMAIL_HOLDERS_BOUND);
  for (const holder of holders) {
    if (holder._id === args.userId) {
      continue;
    }
    await ctx.db.patch("users", holder._id, {
      email: undefined,
      updatedAt: args.now,
    });
  }
}

export async function userByTokenIdentifier(
  ctx: QueryCtx,
  tokenIdentifier: string,
) {
  return await ctx.db
    .query("users")
    .withIndex("by_tokenIdentifier", (q) =>
      q.eq("tokenIdentifier", tokenIdentifier),
    )
    .unique();
}

// The refusal a first sign-in gets when the identity carries no usable name.
// Written for the user: the apps open account setup for such an account
// (needsPlayerNames), and saving names there files it.
export const ACCOUNT_NAME_REQUIRED =
  "Your account has no name. Choose your player name to continue.";

// What a sign-in stores for this identity.
function accountFields(
  identity: UserIdentityFields,
  existing: Doc<"users"> | null,
) {
  // An account always has a name (schema users.name). Names the player chose
  // here win over the provider's from then on. Before that, a sign-in carrying
  // one stores it; a sign-in without one keeps the stored name, so a
  // provider that stops supplying the claim never strips a player's name
  // off their rosters and standings; and a first sign-in without one is
  // refused rather than filed nameless.
  const playerNames = identity.playerNames ?? existing?.playerNames;
  return {
    // Blank provider strings count as absent (presentText). The email is
    // stored normalized (trimmed, lowercased): it is the key invitations,
    // guest claims, and organizer enrollment by email all match on, and
    // by_email lookups need the one canonical spelling.
    email: claimEmail(identity),
    name: playerNames
      ? listedName(playerNames)
      : (usableProviderName(identity.name) ?? existing?.name),
    avatarUrl: identity.avatarUrl,
  };
}

function matchesIdentity(
  existing: Doc<"users">,
  identity: UserIdentityFields,
): boolean {
  const { email, name, avatarUrl } = accountFields(identity, existing);
  return (
    existing.email === email &&
    existing.name === name &&
    existing.avatarUrl === avatarUrl
  );
}

// The full sign-in: files or refreshes the account, releases its email from
// other rows, accepts its invitations and claims its Guests. Only a sign-in
// runs this (upsertMe, account setup) or a mutation that finds the account
// missing or out of date (ensureCurrentUser). The apps watch signInDue and
// hasUnclaimedGuest to know when it has something to do.
export async function upsertUser(
  ctx: MutationCtx,
  identity: UserIdentityFields,
): Promise<Id<"users">> {
  const now = Date.now();
  const existing = await userByTokenIdentifier(ctx, identity.tokenIdentifier);
  const { email, name, avatarUrl } = accountFields(identity, existing);
  const playerNames = identity.playerNames ?? existing?.playerNames;
  if (name === undefined) {
    throw userError(ACCOUNT_NAME_REQUIRED);
  }
  const patch = {
    email,
    name,
    avatarUrl,
    updatedAt: now,
    ...(identity.playerNames && {
      playerNames: identity.playerNames,
      usernameKey: usernameKey(identity.playerNames.username),
    }),
  };

  let userId: Id<"users">;
  if (existing) {
    userId = existing._id;
    if (identity.playerNames || !matchesIdentity(existing, identity)) {
      await ctx.db.patch("users", userId, patch);
    }
  } else {
    userId = await ctx.db.insert("users", {
      tokenIdentifier: identity.tokenIdentifier,
      publicCode: await nextUserPublicCode(ctx, now),
      profileVisibility: "public",
      historyVisibility: "public",
      ...patch,
    });
  }
  // Every sign-in, not only an email change: one bounded index read, and a
  // row left holding a stale copy is released by the address's next owner
  // whenever they next sign in.
  if (email !== undefined) {
    await releaseEmailFromOtherUsers(ctx, { userId, email, now });
  }
  // Keep the name stamps denormalized onto the account's registrations,
  // badges, and standings rows true (see registrationNameStamp): an account
  // renamed at the provider reaches every roster and the player standings on
  // its next sign-in, and a chosen name reaches them as it is saved.
  if (existing && (identity.playerNames || existing.name !== name)) {
    await syncRegistrationNameStamps(
      ctx,
      userId,
      registrationNameStamp({ name, playerNames }),
      now,
    );
  }

  await acceptPendingInvitations(ctx, {
    verified: identity.emailVerified === true,
    userId,
    email,
    now,
  });
  // Guest Claim retains its existing missing-flag policy (ADR 0002).
  await claimGuestParticipants(ctx, {
    userId,
    email,
    now,
  });

  return userId;
}

function identityFields(
  identity: UserIdentity,
  playerNames?: PlayerNames,
): UserIdentityFields {
  return {
    tokenIdentifier: identity.tokenIdentifier,
    emailVerified: identity.emailVerified,
    email: identity.email,
    name: identity.name,
    avatarUrl: identity.pictureUrl,
    playerNames,
  };
}

// The account for a write that can file something new under it (an entry, a
// badge, an organization), so its email and name must be the caller's current
// ones. An account already up to date costs one read: its sign-in has run or
// is due in the app (signInDue, hasUnclaimedGuest), and an entry a Guest holds
// in the event being entered is claimed there (heldOrClaimedEntry). A write on
// something the account already holds needs only requireCurrentUser.
export async function ensureCurrentUser(
  ctx: MutationCtx,
): Promise<Doc<"users">> {
  const identity = identityFields(await requireIdentity(ctx));
  const existing = await userByTokenIdentifier(ctx, identity.tokenIdentifier);
  return existing && matchesIdentity(existing, identity)
    ? existing
    : await signInCurrentUser(ctx);
}

// `playerNames` are the names account setup is saving. They stand in for the
// provider's, so filing the account and its Claim never use the provider's.
export async function signInCurrentUser(
  ctx: MutationCtx,
  playerNames?: PlayerNames,
): Promise<Doc<"users">> {
  const identity = await requireIdentity(ctx);
  const userId = await upsertUser(ctx, identityFields(identity, playerNames));
  const user = await ctx.db.get("users", userId);
  if (!user) {
    throw new Error("User not found");
  }
  return user;
}

// What a sign-in would settle for the viewer besides claiming a Guest, which
// hasUnclaimedGuest reports: null for nothing, else a key that names it. The
// apps don't repeat a key for a while. Two open sessions can hold different
// tokens for one account until both refresh, and each would otherwise keep
// undoing the other's write. It must turn null once upsertUser has run, or the
// apps would sign in again on every page load.
export async function signInDue(ctx: QueryCtx): Promise<string | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return null;
  const fields = identityFields(identity);
  const user = await userByTokenIdentifier(ctx, fields.tokenIdentifier);
  const account = accountFields(fields, user);
  const due: unknown[] = [];
  if (!user || !matchesIdentity(user, fields)) {
    due.push([account.email, account.name, account.avatarUrl]);
  }
  if (account.email !== undefined) {
    for (const holder of await usersHoldingEmail(ctx, account.email)) {
      if (holder._id !== user?._id) due.push(holder._id);
    }
    const invitations = await pendingInvitations(
      ctx,
      account.email,
      identity.emailVerified === true,
    );
    for (const { _id, organizationId } of invitations) {
      // A sign-in leaves a suspended organization's invitation pending.
      const organization = await ctx.db.get("organizations", organizationId);
      if (organization?.suspensionReason === undefined) due.push(_id);
    }
  }
  return due.length > 0 ? JSON.stringify(due) : null;
}

// Whether the viewer still has account setup to do: they are signed in and
// have not chosen their names, whether or not an account is filed yet. The
// apps hold the sign-in (upsertMe) back until this is false, so a real name
// from the provider never reaches a roster or profile before the player has
// chosen how to be listed.
export async function needsPlayerNames(ctx: QueryCtx): Promise<boolean> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return false;
  const user = await userByTokenIdentifier(ctx, identity.tokenIdentifier);
  return user?.playerNames === undefined;
}

export const USERNAME_TAKEN = "That username is taken. Choose another.";

// Account setup and later edits (CONTEXT.md "Player Name"). The username
// read and the write share this transaction, so two players racing for one
// username cannot both get it. The re-stamp carries the new name onto the
// account's entries and current standings. Pairings already made keep theirs.
export async function savePlayerNames(
  ctx: MutationCtx,
  draft: PlayerNamesDraft,
): Promise<Id<"users">> {
  const parsed = parsePlayerNames(draft);
  if ("errors" in parsed) {
    throw userError(
      Object.values(parsed.errors)[0] ?? "Check your names and try again.",
    );
  }
  const { tokenIdentifier } = await requireIdentity(ctx);
  const holder = await ctx.db
    .query("users")
    .withIndex("by_usernameKey", (q) =>
      q.eq("usernameKey", usernameKey(parsed.names.username)),
    )
    .unique();
  if (holder && holder.tokenIdentifier !== tokenIdentifier)
    throw userError(USERNAME_TAKEN);
  const user = await signInCurrentUser(ctx, parsed.names);
  return user._id;
}

// Filter before the batch limit so pending email invitations cannot
// crowd out manual ones. Missing and false sort before true in the index.
async function pendingInvitations(
  ctx: QueryCtx,
  email: string,
  verified: boolean,
) {
  return await ctx.db
    .query("organizationInvitations")
    .withIndex("by_email_and_status_and_requiresVerifiedEmail", (q) =>
      q
        .eq("email", email)
        .eq("status", "pending")
        .lte("requiresVerifiedEmail", verified),
    )
    .take(64);
}

// Invitations are keyed by email. When a user signs in (or refreshes their
// profile) we activate any memberships they were invited to. An invitation
// grants a membership and never changes an active one: inviteMember refuses
// an address an active member carries, but an invitation can still reach an
// active member — one issued to an address their provider email later moved
// to. Applying it would rewrite their role, demoting an owner (even the last
// one) or admin to the invited role, or promoting staff. Such an invitation
// is closed as expired with the membership untouched; changing an active
// member's role is not an invitation's job. An inactive or pending
// membership is reactivated with the invited role, as a fresh one is.
async function acceptPendingInvitations(
  ctx: MutationCtx,
  args: {
    userId: Id<"users">;
    email?: string;
    verified: boolean;
    now: number;
  },
) {
  if (!args.email) {
    return;
  }

  const email = normalizeEmail(args.email);
  const pending = await pendingInvitations(ctx, email, args.verified);

  for (const invitation of pending) {
    const existing = await ctx.db
      .query("organizationMemberships")
      .withIndex("by_organizationId_and_userId_and_status", (q) =>
        q
          .eq("organizationId", invitation.organizationId)
          .eq("userId", args.userId),
      )
      .unique();

    // An archived workspace preserves existing access to private history.
    // Do not give a new invitee that access while managers cannot revoke it.
    const organization = await ctx.db.get(
      "organizations",
      invitation.organizationId,
    );
    // Keep the invitation for when the organization is reinstated.
    if (organization?.suspensionReason !== undefined) continue;
    if (
      !isOperating(organization) ||
      invitation.invitationEpoch !== organization.invitationEpoch ||
      existing?.status === "active"
    ) {
      await ctx.db.patch("organizationInvitations", invitation._id, {
        status: "expired",
        updatedAt: args.now,
      });
      continue;
    }

    if (existing) {
      await ctx.db.patch("organizationMemberships", existing._id, {
        role: invitation.role,
        status: "active",
        email,
        updatedAt: args.now,
      });
    } else {
      await ctx.db.insert("organizationMemberships", {
        organizationId: invitation.organizationId,
        userId: args.userId,
        email,
        role: invitation.role,
        status: "active",
        updatedAt: args.now,
      });
    }

    await ctx.db.patch("organizationInvitations", invitation._id, {
      status: "accepted",
      updatedAt: args.now,
    });
  }
}
