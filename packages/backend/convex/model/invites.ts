import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { generateCode, mintUniqueCode, normalizeCode } from "./codes";

// Invite links (see CONTEXT.md "Invite Link"): one shared join code per
// tournament that grants view and registration access whatever the event's
// visibility — the way into a private event. The code is a bearer secret, so
// it lives in its own table (see schema.ts "tournamentInvites") and only the
// organizer invite endpoints ever return it. A convention's link is the same
// grant for its page and its badges, kept in "conventionInvites".

// 10 characters × 5 bits = 50 bits of entropy: far beyond guessable for a
// tournament join code, short enough to read aloud. Fixed apart from the
// 6-character public code so /join/<code> can tell the two apart (see
// model/codes.ts).
export const INVITE_CODE_LENGTH = 10;

// Parses a code as it arrives from a URL or a keyboard (see normalizeCode).
// Returns the canonical stored form, or null for anything that doesn't fit.
export function normalizeInviteCode(value: string): string | null {
  return normalizeCode(value, INVITE_CODE_LENGTH);
}

// At most one invite row exists per tournament or series (the verbs below
// upsert through these indexes), so unique() is safe.
export async function inviteForSeries(
  ctx: QueryCtx,
  seriesId: Id<"eventSeries">,
) {
  return await ctx.db
    .query("eventSeriesInvites")
    .withIndex("by_seriesId", (q) => q.eq("seriesId", seriesId))
    .unique();
}

// The live invite that opens this tournament. Sessions of a series share the
// series' one (CONTEXT.md "Series"), so there is a single link to revoke.
export async function inviteForTournament(
  ctx: QueryCtx,
  tournament: InviteOwner,
) {
  return tournament.seriesId
    ? await inviteForSeries(ctx, tournament.seriesId)
    : await ownInvite(ctx, tournament._id);
}

type InviteOwner = Pick<Doc<"tournaments">, "_id" | "seriesId">;

async function ownInvite(ctx: QueryCtx, tournamentId: Id<"tournaments">) {
  return await ctx.db
    .query("tournamentInvites")
    .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
    .unique();
}

export async function deleteInvite(ctx: MutationCtx, tournament: InviteOwner) {
  if (tournament.seriesId) {
    const invite = await inviteForSeries(ctx, tournament.seriesId);
    if (invite) await ctx.db.delete("eventSeriesInvites", invite._id);
    return;
  }
  const invite = await ownInvite(ctx, tournament._id);
  if (invite) await ctx.db.delete("tournamentInvites", invite._id);
}

// Issues a fresh code, replacing any the tournament or its series had.
export async function issueInvite(
  ctx: MutationCtx,
  tournament: InviteOwner,
): Promise<string> {
  const code = await mintUniqueInviteCode(ctx);
  await deleteInvite(ctx, tournament);
  await insertInvite(ctx, tournament, code);
  return code;
}

async function insertInvite(
  ctx: MutationCtx,
  { _id, seriesId }: InviteOwner,
  code: string,
) {
  const updatedAt = Date.now();
  if (seriesId)
    await ctx.db.insert("eventSeriesInvites", { seriesId, code, updatedAt });
  else
    await ctx.db.insert("tournamentInvites", {
      tournamentId: _id,
      code,
      updatedAt,
    });
}

// A tournament's link becomes its series' when it first goes on demand, so a
// copy already printed keeps working and there is still one to revoke.
export async function moveInviteToSeries(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
  seriesId: Id<"eventSeries">,
) {
  const invite = await ownInvite(ctx, tournamentId);
  if (!invite) return;
  await ctx.db.delete("tournamentInvites", invite._id);
  await insertInvite(ctx, { _id: tournamentId, seriesId }, invite.code);
}

// Whether a caller-supplied code is the tournament's live invite code. Setup
// events are excluded outright: an invite link is a sharing surface, and
// nothing is shareable before publication (matching isPubliclyViewable).
// This is only an access grant — it never overrides entry decisions
// (a rejected row stays rejected), capacity, or lifecycle gates, all of
// which the callers keep enforcing on top.
export async function inviteCodeGrantsAccess(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  rawCode: string | undefined,
): Promise<boolean> {
  if (
    rawCode === undefined ||
    tournament.lifecycle === "setup" ||
    tournament.suspended
  ) {
    return false;
  }
  const code = normalizeInviteCode(rawCode);
  if (code === null) {
    return false;
  }
  const invite = await inviteForTournament(ctx, tournament);
  return invite !== null && invite.code === code;
}

// Mints a code no other tournament or series holds. Collisions are astronomically
// unlikely at 50 bits, but the by_code index makes ruling them out one read,
// and resolveJoinCode's unique() lookup depends on it.
async function mintUniqueInviteCode(ctx: MutationCtx): Promise<string> {
  return await mintUniqueCode(INVITE_CODE_LENGTH, async (code) => {
    for (const table of ["tournamentInvites", "eventSeriesInvites"] as const) {
      const taken = await ctx.db
        .query(table)
        .withIndex("by_code", (q) => q.eq("code", code))
        .unique();
      if (taken) return true;
    }
    return false;
  });
}

// At most one invite row exists per convention, as for tournaments.
export async function inviteForConvention(
  ctx: QueryCtx,
  conventionId: Id<"conventions">,
) {
  return await ctx.db
    .query("conventionInvites")
    .withIndex("by_conventionId", (q) => q.eq("conventionId", conventionId))
    .unique();
}

// Whether a caller-supplied code is the convention's live invite code. It
// opens the convention page and first-time badge entry, nothing else: ticket
// sale windows, capacity, payment, the badge gate, and each child event's own
// visibility all still apply. An unpublished convention stays hidden.
export async function conventionInviteGrantsAccess(
  ctx: QueryCtx,
  convention: Doc<"conventions">,
  rawCode: string | undefined,
): Promise<boolean> {
  if (
    rawCode === undefined ||
    convention.lifecycle === "setup" ||
    convention.suspended
  ) {
    return false;
  }
  const code = normalizeInviteCode(rawCode);
  if (code === null) {
    return false;
  }
  const invite = await inviteForConvention(ctx, convention._id);
  return invite !== null && invite.code === code;
}

export async function deleteConventionInvite(
  ctx: MutationCtx,
  conventionId: Id<"conventions">,
) {
  const existing = await inviteForConvention(ctx, conventionId);
  if (existing) {
    await ctx.db.delete("conventionInvites", existing._id);
  }
}

// Issues the convention a fresh code, replacing any code it had. A code is
// only ever compared with its own convention's row, so it needs no
// uniqueness check against the others.
export async function issueConventionInvite(
  ctx: MutationCtx,
  conventionId: Id<"conventions">,
): Promise<string> {
  const code = generateCode(INVITE_CODE_LENGTH);
  const existing = await inviteForConvention(ctx, conventionId);
  const now = Date.now();
  if (existing) {
    await ctx.db.patch("conventionInvites", existing._id, {
      code,
      updatedAt: now,
    });
  } else {
    await ctx.db.insert("conventionInvites", {
      conventionId,
      code,
      updatedAt: now,
    });
  }
  return code;
}
