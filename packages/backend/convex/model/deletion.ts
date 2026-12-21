import { expireStaff } from "./eventStaff";
import { purgeConductBatch } from "./conductRetention";
import type { Id, TableNames } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { resultRevisionsForMatch } from "./matchResults";
import type { MoneyRowOwner } from "./paidEventOwner";
import {
  ownerOrdersQuery,
  ownerPayoutsQuery,
  ownerRefundsQuery,
} from "./paidEventOwner";
import { MAX_TOURNAMENT_PHASES } from "./phases";
import { MAX_TICKET_TYPES_PER_CONVENTION } from "./ticketTypes";
import { matchPlayers, roundMatches } from "./tournaments";

// Deletion budget per transaction. Each invocation deletes at most this many
// documents so a max-capacity tournament stays within Convex transaction
// limits; callers reschedule until cleared.
const DELETE_BATCH_SIZE = 512;
// Keep the existing 64-row page for a single match's correction history.
// A longer history resumes in a fresh transaction.
const REVISION_BATCH_SIZE = 64;

// One batch's shared bookkeeping, threaded through every drain helper so the
// whole pass spends a single budget and reports one completion verdict.
type DeletionPass = {
  budget: number;
  // When a page comes back full there may be rows beyond the cursor, so the
  // pass cannot prove the event is cleared even if budget remains.
  sawFullPage: boolean;
};

function newDeletionPass(): DeletionPass {
  return { budget: DELETE_BATCH_SIZE, sawFullPage: false };
}

// Deletes one fetched page of rows under the pass's budget. False means the
// budget ran out mid-page and the caller should stop the pass.
async function drainPage(
  ctx: MutationCtx,
  pass: DeletionPass,
  rows: Array<{ _id: Id<TableNames> }>,
  pageSize: number,
): Promise<boolean> {
  pass.sawFullPage ||= rows.length === pageSize;
  for (const row of rows) {
    if (pass.budget < 1) {
      return false;
    }
    await ctx.db.delete(row._id);
    pass.budget -= 1;
  }
  return true;
}

// Drain orders before payouts so a webhook for a surviving charge can
// still see its settled payout. Shared by both event kinds — the rows are only
// reachable here after the delete guard proved every order terminal and
// every refund settled (requireEventPaymentsSettled), so they are pure
// history by now.
async function drainPaidEventMoneyRows(
  ctx: MutationCtx,
  pass: DeletionPass,
  owner: MoneyRowOwner,
): Promise<boolean> {
  const paymentOrders = await ownerOrdersQuery(ctx, owner).take(512);
  if (!(await drainPage(ctx, pass, paymentOrders, 512))) {
    return false;
  }
  const paymentRefunds = await ownerRefundsQuery(ctx, owner).take(512);
  if (!(await drainPage(ctx, pass, paymentRefunds, 512))) {
    return false;
  }

  const payouts = await ownerPayoutsQuery(ctx, owner).take(4);
  pass.sawFullPage ||= payouts.length === 4;
  for (const payout of payouts) {
    const transfers = await ctx.db
      .query("payoutTransfers")
      .withIndex("by_payoutId_and_status", (q) => q.eq("payoutId", payout._id))
      .take(512);
    const transfersPageFull = transfers.length === 512;
    pass.sawFullPage ||= transfersPageFull;
    for (const transfer of transfers) {
      if (pass.budget < 1) {
        return false;
      }
      await ctx.db.delete(transfer._id);
      pass.budget -= 1;
    }
    // A full page may hide transfers past its end; the payout must survive
    // this pass or the next batch could never find them again (they are only
    // reachable through their parent's id).
    if (transfersPageFull || pass.budget < 1) {
      return false;
    }
    await ctx.db.delete(payout._id);
    pass.budget -= 1;
  }

  return true;
}

// Remove producers of work before children so a late scheduled job can
// never recreate a row after its table has drained.
async function drainOutbox(
  ctx: MutationCtx,
  pass: DeletionPass,
  ownerId: Id<"tournaments"> | Id<"conventions">,
) {
  const tournamentId = ctx.db.normalizeId("tournaments", ownerId);
  if (tournamentId) {
    for (const table of [
      "outboxConsumers",
      "deliveries",
      "deliveryAttempts",
      "captureRoutes",
      "personalInvitations",
    ] as const) {
      const rows = await ctx.db
        .query(table)
        .withIndex("by_ownerId", (q) => q.eq("ownerId", tournamentId))
        .take(pass.budget);
      if (!(await drainPage(ctx, pass, rows, pass.budget)) || !pass.budget)
        return false;
    }
  }
  const overrides = await ctx.db
    .query("notificationOverrides")
    .withIndex("by_ownerId", (q) => q.eq("ownerId", ownerId))
    .take(pass.budget);
  if (!(await drainPage(ctx, pass, overrides, pass.budget)) || !pass.budget)
    return false;
  const events = await ctx.db
    .query("domainEvents")
    .withIndex("by_ownerId", (q) => q.eq("ownerId", ownerId))
    .take(pass.budget);
  return (await drainPage(ctx, pass, events, pass.budget)) && pass.budget > 0;
}

// No staff enrollment can succeed after cancellation or closure. Remove
// the replay markers separately from entries (a seat can have many).
export async function eraseRosterEmails(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
  limit: number,
) {
  const markers = await ctx.db
    .query("rosterEnrollmentEmails")
    .withIndex("by_tournamentId_and_emailKey", (q) =>
      q.eq("tournamentId", tournamentId),
    )
    .take(limit);
  for (const marker of markers) await ctx.db.delete(marker._id);
  return markers.length;
}

// Deletes up to DELETE_BATCH_SIZE operational documents for a tournament:
// phases with their rounds, matches, result revisions, match players, standings
// and player-meeting seats, then decklists, payment history, registrations, test
// players (and their synthetic users), audit events, test configs, and the
// invite link. Returns true once everything is cleared; false means more
// data remains and the caller should run another batch (e.g. by rescheduling
// itself via ctx.scheduler.runAfter).
export async function deleteTournamentOperationalDataBatch(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
): Promise<boolean> {
  const pass = newDeletionPass();
  const answers = await ctx.db
    .query("registrationAnswers")
    .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
    .take(256);
  if (!(await drainPage(ctx, pass, answers, 256)) || answers.length === 256)
    return false;
  pass.budget -= await expireStaff(ctx, tournamentId);
  const purged = await purgeConductBatch(ctx, tournamentId);
  if (!purged.done) return false;
  pass.budget -= purged.count;

  // Pending cleanup already suppresses every read. Retire the URL before
  // rebuilding a test roster, and cap pages of assignments with undo history.
  for (const table of [
    "broadcastSources",
    "broadcastProductions",
    "broadcastAssignments",
  ] as const) {
    if (pass.budget < 1) return false;
    const limit = Math.min(pass.budget, 64);
    const page = await ctx.db
      .query(table)
      .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
      .take(limit);
    if (!(await drainPage(ctx, pass, page, limit)) || page.length === limit)
      return false;
  }

  const phases = await ctx.db
    .query("tournamentPhases")
    .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
    .take(MAX_TOURNAMENT_PHASES);
  pass.sawFullPage ||= phases.length === MAX_TOURNAMENT_PHASES;

  for (const phase of phases) {
    const rounds = await ctx.db
      .query("tournamentRounds")
      .withIndex("by_tournamentPhaseId", (q) =>
        q.eq("tournamentPhaseId", phase._id),
      )
      .take(128);
    pass.sawFullPage ||= rounds.length === 128;
    for (const round of rounds) {
      const matches = await roundMatches(ctx, round._id);
      pass.sawFullPage ||= matches.length === 512;
      for (const match of matches) {
        const players = await matchPlayers(ctx, match._id);
        // Reserve the seats and match so the last revision goes away with
        // its parent. Read one extra row to distinguish an exact final page.
        const limit = Math.min(
          REVISION_BATCH_SIZE,
          pass.budget - players.length - 1,
        );
        if (limit < 1) {
          return false;
        }
        const revisions = await resultRevisionsForMatch(ctx, match._id).take(
          limit + 1,
        );
        for (const revision of revisions.slice(0, limit)) {
          await ctx.db.delete(revision._id);
          pass.budget -= 1;
        }
        // The next pass finds the remaining revisions through this match.
        if (revisions.length > limit) {
          return false;
        }
        for (const player of players) {
          await ctx.db.delete(player._id);
          pass.budget -= 1;
        }
        await ctx.db.delete(match._id);
        pass.budget -= 1;
      }
      const standings = await ctx.db
        .query("roundStandings")
        .withIndex("by_tournamentRoundId_and_rank", (q) =>
          q.eq("tournamentRoundId", round._id),
        )
        .take(512);
      if (!(await drainPage(ctx, pass, standings, 512))) {
        return false;
      }
      if (pass.budget < 1) {
        return false;
      }
      await ctx.db.delete(round._id);
      pass.budget -= 1;
    }
    const seats = await ctx.db
      .query("playerMeetingSeats")
      .withIndex("by_tournamentPhaseId_and_tableNumber", (q) =>
        q.eq("tournamentPhaseId", phase._id),
      )
      .take(512);
    if (!(await drainPage(ctx, pass, seats, 512))) {
      return false;
    }
    if (pass.budget < 1) {
      return false;
    }
    await ctx.db.delete(phase._id);
    pass.budget -= 1;
  }

  // Keep the read budget bounded even for full boards with long UTF-8 names
  // and raw paste text. A full page continues in a new transaction.
  const originals = await ctx.db
    .query("tournamentDecklistOriginals")
    .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
    .take(8);
  if (!(await drainPage(ctx, pass, originals, 8)) || originals.length === 8) {
    return false;
  }

  const decklists = await ctx.db
    .query("tournamentDecklists")
    .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
    .take(8);
  if (!(await drainPage(ctx, pass, decklists, 8)) || decklists.length === 8) {
    return false;
  }

  if (
    !(await drainPaidEventMoneyRows(ctx, pass, {
      kind: "tournament",
      tournamentId,
    }))
  ) {
    return false;
  }

  if (pass.budget <= 0) return false;
  pass.budget -= await eraseRosterEmails(ctx, tournamentId, pass.budget);
  if (pass.budget === 0) return false;
  const registrations = await ctx.db
    .query("tournamentRegistrations")
    .withIndex("by_tournamentId_and_tournamentStartDate", (q) =>
      q.eq("tournamentId", tournamentId),
    )
    .take(512);
  if (!(await drainPage(ctx, pass, registrations, 512))) {
    return false;
  }

  const testPlayers = await ctx.db
    .query("testTournamentPlayers")
    .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
    .take(512);
  pass.sawFullPage ||= testPlayers.length === 512;
  for (const testPlayer of testPlayers) {
    if (pass.budget < 2) {
      return false;
    }
    await ctx.db.delete(testPlayer._id);
    // A dummy player's Guest participant belongs to this tournament alone,
    // so it dies with the test data.
    await ctx.db.delete(testPlayer.participantId);
    pass.budget -= 2;
  }

  const auditEvents = await ctx.db
    .query("tournamentAuditEvents")
    .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
    .take(512);
  if (!(await drainPage(ctx, pass, auditEvents, 512))) {
    return false;
  }

  const configs = await ctx.db
    .query("tournamentTestConfigs")
    .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
    .take(16);
  if (!(await drainPage(ctx, pass, configs, 16))) {
    return false;
  }

  // At most one invite row exists per tournament, but sweep like the rest so
  // the invariant lives in the invite mutations alone.
  const invites = await ctx.db
    .query("tournamentInvites")
    .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
    .take(16);
  if (!(await drainPage(ctx, pass, invites, 16))) {
    return false;
  }

  return (
    !pass.sawFullPage &&
    pass.budget > 0 &&
    (await drainOutbox(ctx, pass, tournamentId))
  );
}

// Deletes up to DELETE_BATCH_SIZE operational documents for a convention:
// child events are force-detached (patched, not deleted — deleting a
// convention preserves the events it hosted, TODO.md §4), then the shared
// payment-history drain, badges, ticket types, and audit events.
export async function deleteConventionOperationalDataBatch(
  ctx: MutationCtx,
  conventionId: Id<"conventions">,
): Promise<boolean> {
  const pass = newDeletionPass();

  if (!(await drainOutbox(ctx, pass, conventionId))) return false;
  // Force-detach children first so no tournament ever points at a deleted
  // convention. Patches spend the same write budget as deletes.
  const children = await ctx.db
    .query("tournaments")
    .withIndex("by_conventionId_and_startDate", (q) =>
      q.eq("conventionId", conventionId),
    )
    .take(512);
  pass.sawFullPage ||= children.length === 512;
  for (const child of children) {
    if (pass.budget < 1) {
      return false;
    }
    await ctx.db.patch(child._id, {
      conventionId: undefined,
      updatedAt: Date.now(),
    });
    pass.budget -= 1;
  }

  if (
    !(await drainPaidEventMoneyRows(ctx, pass, {
      kind: "convention",
      conventionId,
    }))
  ) {
    return false;
  }

  const badges = await ctx.db
    .query("conventionRegistrations")
    .withIndex("by_conventionId_and_participantId", (q) =>
      q.eq("conventionId", conventionId),
    )
    .take(512);
  if (!(await drainPage(ctx, pass, badges, 512))) {
    return false;
  }

  // Ticket types die with their convention (the money and badge rows that
  // referenced them are already gone by this point in the batch).
  const ticketTypes = await ctx.db
    .query("conventionTicketTypes")
    .withIndex("by_conventionId_and_sortOrder", (q) =>
      q.eq("conventionId", conventionId),
    )
    .take(MAX_TICKET_TYPES_PER_CONVENTION);
  if (
    !(await drainPage(ctx, pass, ticketTypes, MAX_TICKET_TYPES_PER_CONVENTION))
  ) {
    return false;
  }

  const auditEvents = await ctx.db
    .query("conventionAuditEvents")
    .withIndex("by_conventionId", (q) => q.eq("conventionId", conventionId))
    .take(512);
  if (!(await drainPage(ctx, pass, auditEvents, 512))) {
    return false;
  }

  return !pass.sawFullPage;
}
