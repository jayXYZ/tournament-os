import type { PaginationOptions } from "convex/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { canInviteMembers } from "../validators";
import {
  currentUserOrNull,
  getActiveMembership,
  requireCurrentUser,
} from "./access";
import { logAuditEvent } from "./auditLog";
import { mintUniqueCode, normalizeCode } from "./codes";
import { userError } from "./errors";
import { requirePageSize } from "./pagination";
import { registrationForUser } from "./registrations";
import { requireOrganizerAccess } from "./tournaments";

// Bound the settings list and synchronous retirement on cancellation or completion.
const LIMIT = 32;
const CODE_LENGTH = 16;
type Assignment = Doc<"eventStaff">;

function byCode(ctx: QueryCtx, code: string) {
  return ctx.db
    .query("eventStaffCodes")
    .withIndex("by_code", (q) => q.eq("code", code))
    .unique();
}

// Only the helper can identify their account. No search by name, email or profile number.
export async function issueCode(ctx: MutationCtx) {
  const user = await requireCurrentUser(ctx);
  const previous = await ctx.db
    .query("eventStaffCodes")
    .withIndex("by_userId", (q) => q.eq("userId", user._id))
    .unique();
  const code = await mintUniqueCode(
    CODE_LENGTH,
    async (candidate) => !!(await byCode(ctx, candidate)),
  );
  if (previous) await ctx.db.delete(previous._id);
  await ctx.db.insert("eventStaffCodes", {
    userId: user._id,
    code,
    expiresAt: Date.now() + 15 * 60_000,
  });
  return code;
}

function assignments(ctx: QueryCtx, tournamentId: Id<"tournaments">) {
  return ctx.db
    .query("eventStaff")
    .withIndex("by_tournamentId_and_userId", (q) =>
      q.eq("tournamentId", tournamentId),
    )
    .take(LIMIT);
}

export async function expireStaff(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
) {
  const rows = await assignments(ctx, tournamentId);
  for (const row of rows) await ctx.db.delete(row._id);
  return rows.length;
}

function open(tournament: Doc<"tournaments">) {
  return (
    tournament.format !== "registration only" &&
    !tournament.pendingCleanup &&
    tournament.lifecycle !== "completed" &&
    tournament.lifecycle !== "cancelled"
  );
}

export async function manage(
  ctx: QueryCtx,
  { tournamentId }: { tournamentId: Id<"tournaments"> },
) {
  const { membership, tournament } = await requireOrganizerAccess(
    ctx,
    tournamentId,
  );
  if (!canInviteMembers(membership.role) || !open(tournament)) return null;
  return Promise.all(
    (await assignments(ctx, tournamentId)).map(async (row) => {
      const staff = await ctx.db.get(row.userId);
      return {
        assignmentId: row._id,
        role: row.role,
        name: staff?.name ?? "Unknown account",
        account: staff?.publicCode ?? null,
      };
    }),
  );
}

async function manager(ctx: MutationCtx, tournamentId: Id<"tournaments">) {
  const { membership, user, tournament } = await requireOrganizerAccess(
    ctx,
    tournamentId,
  );
  if (!canInviteMembers(membership.role) || !open(tournament))
    throw new Error("Unauthorized");
  return { user, tournament };
}

function byLink(ctx: QueryCtx, link: string) {
  return ctx.db
    .query("eventStaff")
    .withIndex("by_link", (q) => q.eq("link", link))
    .unique();
}

export async function assign(
  ctx: MutationCtx,
  {
    tournamentId,
    role,
    code,
  }: {
    tournamentId: Id<"tournaments">;
    role: Assignment["role"];
    code: string;
  },
) {
  const { user, tournament } = await manager(ctx, tournamentId);
  const key = normalizeCode(code, CODE_LENGTH);
  const request = key && (await byCode(ctx, key));
  const staff = request && (await ctx.db.get(request.userId));
  if (!request || request.expiresAt <= Date.now() || !staff)
    throw userError("Ask for a new staff code.");
  if (await getActiveMembership(ctx, tournament.organizationId, staff._id))
    throw userError("This account already has organization access.");
  const existing = await assignments(ctx, tournamentId);
  if (existing.some((row) => row.userId === staff._id))
    throw userError("Revoke the current role before assigning another.");
  if (existing.length >= LIMIT)
    throw userError("A tournament can have up to 32 visiting staff.");
  if (await competing(ctx, tournamentId, staff._id))
    throw userError("Confirmed entrants cannot staff this tournament.");
  const link = await mintUniqueCode(
    24,
    async (candidate) => !!(await byLink(ctx, candidate)),
  );
  const assignmentId = await ctx.db.insert("eventStaff", {
    tournamentId,
    userId: staff._id,
    role,
    link,
  });
  await ctx.db.delete(request._id);
  await logAuditEvent(ctx, {
    tournamentId,
    actor: user,
    actorRole: "organizer",
    event: {
      type: "event_staff_changed",
      action: "assigned",
      assignmentId,
      role,
      staffId: staff._id,
      staffName: staff.name,
    },
  });
  return assignmentId;
}

export async function revoke(
  ctx: MutationCtx,
  {
    tournamentId,
    assignmentId,
  }: { tournamentId: Id<"tournaments">; assignmentId: Id<"eventStaff"> },
) {
  const { user } = await manager(ctx, tournamentId);
  const row = await ctx.db.get(assignmentId);
  if (!row || row.tournamentId !== tournamentId)
    throw userError("This assignment is no longer available.");
  const staff = await ctx.db.get(row.userId);
  await ctx.db.delete(assignmentId);
  await logAuditEvent(ctx, {
    tournamentId,
    actor: user,
    actorRole: "organizer",
    event: {
      type: "event_staff_changed",
      action: "revoked",
      assignmentId,
      role: row.role,
      staffId: row.userId,
      staffName: staff?.name ?? "Unknown account",
    },
  });
  return null;
}

async function competing(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
  userId: Id<"users">,
) {
  return (
    (await registrationForUser(ctx, tournamentId, userId))?.entryStatus ===
    "confirmed"
  );
}

async function activeTournament(ctx: QueryCtx, row: Assignment) {
  const event = await ctx.db.get(row.tournamentId);
  if (
    !event ||
    !open(event) ||
    (await ctx.db.get(event.organizationId))?.status !== "active" ||
    (await competing(ctx, event._id, row.userId))
  )
    return null;
  return event;
}

export async function mine(
  ctx: QueryCtx,
  { paginationOpts }: { paginationOpts: PaginationOptions },
) {
  const user = await requireCurrentUser(ctx);
  requirePageSize(paginationOpts.numItems, 50);
  const result = await ctx.db
    .query("eventStaff")
    .withIndex("by_userId", (q) => q.eq("userId", user._id))
    .order("desc")
    .paginate(paginationOpts);
  const rows = await Promise.all(
    result.page.map(async (row) => {
      const event = await activeTournament(ctx, row);
      return event
        ? { link: row.link, name: event.name, role: row.role }
        : null;
    }),
  );
  return { ...result, page: rows.filter((row) => row !== null) };
}

// A link identifies a particular grant, never the viewer. Revoking and
// reassigning the same role cannot revive an old tab or its pending edits.
export async function staffAccess(ctx: QueryCtx, link: string) {
  const user = await currentUserOrNull(ctx);
  if (!user) return null;
  const row = await byLink(ctx, link);
  if (!row || row.userId !== user._id) return null;
  const tournament = await activeTournament(ctx, row);
  return tournament
    ? { user, tournament, role: row.role, staffId: row._id }
    : null;
}

// A Coverage appointment is scoped to the row the organizer actually reviewed.
export async function coverageHelper(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
  staffId: Id<"eventStaff">,
) {
  const row = await ctx.db.get(staffId);
  if (
    !row ||
    row.tournamentId !== tournamentId ||
    row.role !== "coverage" ||
    !(await activeTournament(ctx, row))
  )
    return null;
  return await ctx.db.get(row.userId);
}
