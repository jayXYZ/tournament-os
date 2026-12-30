import { v, type Infer } from "convex/values";

import { computeOrderBreakdown } from "@paper-pairings/shared/payment-fees";

import type { Doc } from "../_generated/dataModel";
import { mutation, query, type MutationCtx } from "../_generated/server";
import {
  canViewConvention,
  requireConvention,
  requireConventionEditable,
  requireConventionOrganizerAccess,
} from "../model/conventions";
import { userError } from "../model/errors";
import { requirePayoutsReadyOrganization } from "../model/payments";
import { feeConfigFromEnv } from "../stripe/config";
import {
  MAX_TICKET_TYPES_PER_CONVENTION,
  effectiveSaleEnd,
  hasTicketTypeCapacity,
  isPaidTicketType,
  isTicketTypeOnSale,
  listTicketTypes,
  requireTicketType,
  requireTicketTypeDeletable,
  requireTicketTypePriceEditable,
  ticketTypeHasOrders,
  syncTicketWindow,
  validIncludedTournamentIds,
  validTicketTypeInputs,
  type TicketTypeInputs,
} from "../model/ticketTypes";
import { project, storedDoc } from "../model/views";

// The ticket-type surface (ADR 0004): the organizer's CRUD over a
// convention's passes, and the public listing the convention page sells
// from. The rules live in model/ticketTypes.ts.

const ticketTypeInputArgs = {
  name: v.string(),
  description: v.optional(v.string()),
  priceCents: v.number(),
  capacity: v.optional(v.number()),
  admissionStartDate: v.optional(v.number()),
  admissionEndDate: v.optional(v.number()),
  saleStartDate: v.optional(v.number()),
  saleEndDate: v.optional(v.number()),
  includedTournamentIds: v.optional(v.array(v.id("tournaments"))),
};

// Only organizers get the inclusion list. It can reference unpublished or
// detached children. The tournament page reports the viewer's own benefit.
const publicTicketType = v.object({
  ticketTypeId: v.id("conventionTicketTypes"),
  name: v.string(),
  description: v.union(v.string(), v.null()),
  priceCents: v.number(),
  totalWithFeesCents: v.union(v.number(), v.null()),
  sortOrder: v.number(),
  admissionStartDate: v.union(v.number(), v.null()),
  admissionEndDate: v.union(v.number(), v.null()),
  saleStartDate: v.union(v.number(), v.null()),
  saleEndDate: v.number(),
  onSale: v.boolean(),
  soldOut: v.boolean(),
});

// The public sale listing: every type with derived availability, so the
// page can render sold-out and sale-window states honestly without
// re-implementing the rules. Follows the convention page's own access rule
// (canViewConvention) — a hidden convention exposes no types or prices.
// `now` is the client's clock: the sale-window verdict must flip when the
// window opens or closes, and a query is not rerun merely because time
// advances, so the client refreshes it rather than the handler reading
// Date.now().
export const listPublicTicketTypes = query({
  args: {
    conventionId: v.id("conventions"),
    inviteCode: v.optional(v.string()),
    now: v.number(),
  },
  returns: v.array(publicTicketType),
  handler: async (ctx, args) => {
    const convention = await requireConvention(ctx, args.conventionId);
    if (!(await canViewConvention(ctx, convention, args.inviteCode))) {
      return [];
    }
    const now = args.now;
    const feeConfig = feeConfigFromEnv();
    const ticketTypes = await listTicketTypes(ctx, args.conventionId);
    return ticketTypes.map(
      (ticketType): Infer<typeof publicTicketType> => ({
        ticketTypeId: ticketType._id,
        name: ticketType.name,
        description: ticketType.description ?? null,
        priceCents: ticketType.priceCents,
        // What the buyer pays with fees, from the same shared math the order
        // writer snapshots — one listing subscription instead of a fee-preview
        // query per row.
        totalWithFeesCents: isPaidTicketType(ticketType)
          ? computeOrderBreakdown(ticketType.priceCents, feeConfig).totalCents
          : null,
        sortOrder: ticketType.sortOrder,
        admissionStartDate: ticketType.admissionStartDate ?? null,
        admissionEndDate: ticketType.admissionEndDate ?? null,
        saleStartDate: ticketType.saleStartDate ?? null,
        saleEndDate: effectiveSaleEnd(ticketType, convention),
        onSale: isTicketTypeOnSale(convention, ticketType, now),
        soldOut: !hasTicketTypeCapacity(ticketType),
      }),
    );
  },
});

const managedTicketType = storedDoc("conventionTicketTypes").pick(
  "_id",
  "_creationTime",
  "conventionId",
  "name",
  "description",
  "priceCents",
  "sortOrder",
  "capacity",
  "confirmedCount",
  "admissionStartDate",
  "admissionEndDate",
  "saleStartDate",
  "saleEndDate",
  "includedTournamentIds",
  "updatedAt",
);

// The organizer's full list, with the per-type lock the settings UI needs
// (a priced type with any order keeps its price). `now` is the client's
// clock, as in listPublicTicketTypes.
export const listTicketTypesForOrganizer = query({
  args: { conventionId: v.id("conventions"), now: v.number() },
  returns: v.array(
    managedTicketType.extend({
      effectiveSaleEndDate: v.number(),
      onSale: v.boolean(),
      priceLocked: v.boolean(),
    }),
  ),
  handler: async (ctx, args) => {
    const { convention } = await requireConventionOrganizerAccess(
      ctx,
      args.conventionId,
    );
    const now = args.now;
    const ticketTypes = await listTicketTypes(ctx, args.conventionId);
    return await Promise.all(
      ticketTypes.map(async (ticketType) => ({
        ...project(managedTicketType, ticketType),
        effectiveSaleEndDate: effectiveSaleEnd(ticketType, convention),
        onSale: isTicketTypeOnSale(convention, ticketType, now),
        priceLocked: await ticketTypeHasOrders(ctx, ticketType._id),
      })),
    );
  },
});

async function validatedInputs(
  ctx: MutationCtx,
  convention: Doc<"conventions">,
  args: TicketTypeInputs & {
    includedTournamentIds?: Array<Doc<"tournaments">["_id"]>;
  },
) {
  const inputs = validTicketTypeInputs(convention, args);
  const includedTournamentIds = await validIncludedTournamentIds(
    ctx,
    convention,
    args.includedTournamentIds ?? [],
  );
  return { inputs, includedTournamentIds };
}

// The gate on a price BECOMING paid — create, or an update actually changing
// the price: real conventions only, and only once the organization can be
// paid out (the same rule as the tournament entry fee). Deliberately not
// re-checked on edits that keep a paid price as-is: if Stripe readiness
// regresses after a type sells, the organizer must still be able to edit
// capacity and sale windows — stopping the sale included.
async function requireCanChargeForTickets(
  ctx: MutationCtx,
  convention: Doc<"conventions">,
) {
  if (convention.isTestEvent) {
    throw userError("Test conventions cannot charge for tickets");
  }
  await requirePayoutsReadyOrganization(ctx, convention.organizationId);
}

export const createTicketType = mutation({
  args: {
    conventionId: v.id("conventions"),
    ...ticketTypeInputArgs,
  },
  returns: v.id("conventionTicketTypes"),
  handler: async (ctx, args) => {
    const { convention } = await requireConventionOrganizerAccess(
      ctx,
      args.conventionId,
    );
    requireConventionEditable(convention);
    // New types are only mintable before the convention starts (ADR 0004);
    // editing existing ones — sale windows included — stays open for the
    // whole live run.
    if (Date.now() >= convention.startDate) {
      throw userError(
        "New ticket types cannot be added once the convention has started",
      );
    }
    const existing = await listTicketTypes(ctx, args.conventionId);
    if (existing.length >= MAX_TICKET_TYPES_PER_CONVENTION) {
      throw userError(
        `A convention can offer at most ${MAX_TICKET_TYPES_PER_CONVENTION} ticket types`,
      );
    }
    const { inputs, includedTournamentIds } = await validatedInputs(
      ctx,
      convention,
      args,
    );
    if (isPaidTicketType(inputs)) {
      await requireCanChargeForTickets(ctx, convention);
    }
    const now = Date.now();
    const ticketTypeId = await ctx.db.insert("conventionTicketTypes", {
      conventionId: args.conventionId,
      name: inputs.name,
      description: inputs.description,
      priceCents: inputs.priceCents,
      sortOrder:
        existing.length === 0
          ? 0
          : existing[existing.length - 1]!.sortOrder + 1,
      capacity: inputs.capacity,
      confirmedCount: 0,
      admissionStartDate: inputs.admissionStartDate,
      admissionEndDate: inputs.admissionEndDate,
      saleStartDate: inputs.saleStartDate,
      saleEndDate: inputs.saleEndDate,
      includedTournamentIds,
      updatedAt: now,
    });
    await syncTicketWindow(ctx, args.conventionId, ticketTypeId);
    return ticketTypeId;
  },
});

// Full-field update; the one frozen field is a sold type's price (the
// stored breakdowns snapshotted it). Windows, capacity, name, and comps
// stay live-editable — they are policy the reads consult, not snapshots.
export const updateTicketType = mutation({
  args: {
    ticketTypeId: v.id("conventionTicketTypes"),
    ...ticketTypeInputArgs,
  },
  returns: v.id("conventionTicketTypes"),
  handler: async (ctx, args) => {
    const ticketType = await requireTicketType(ctx, args.ticketTypeId);
    const { convention } = await requireConventionOrganizerAccess(
      ctx,
      ticketType.conventionId,
    );
    requireConventionEditable(convention);
    const { inputs, includedTournamentIds } = await validatedInputs(
      ctx,
      convention,
      args,
    );
    if (inputs.priceCents !== ticketType.priceCents) {
      await requireTicketTypePriceEditable(ctx, ticketType._id);
      if (isPaidTicketType(inputs)) {
        await requireCanChargeForTickets(ctx, convention);
      }
    }
    if (
      inputs.capacity !== undefined &&
      inputs.capacity < ticketType.confirmedCount
    ) {
      throw userError(
        "Ticket capacity cannot be lower than its confirmed badge count",
      );
    }
    await ctx.db.patch("conventionTicketTypes", ticketType._id, {
      name: inputs.name,
      description: inputs.description,
      priceCents: inputs.priceCents,
      capacity: inputs.capacity,
      admissionStartDate: inputs.admissionStartDate,
      admissionEndDate: inputs.admissionEndDate,
      saleStartDate: inputs.saleStartDate,
      saleEndDate: inputs.saleEndDate,
      includedTournamentIds,
      updatedAt: Date.now(),
    });
    await syncTicketWindow(ctx, ticketType.conventionId, ticketType._id);
    return ticketType._id;
  },
});

export const deleteTicketType = mutation({
  args: { ticketTypeId: v.id("conventionTicketTypes") },
  returns: v.id("conventionTicketTypes"),
  handler: async (ctx, args) => {
    const ticketType = await requireTicketType(ctx, args.ticketTypeId);
    const { convention } = await requireConventionOrganizerAccess(
      ctx,
      ticketType.conventionId,
    );
    requireConventionEditable(convention);
    await requireTicketTypeDeletable(ctx, args.ticketTypeId);
    await ctx.db.delete("conventionTicketTypes", args.ticketTypeId);
    await syncTicketWindow(ctx, ticketType.conventionId, ticketType._id);
    return args.ticketTypeId;
  },
});
