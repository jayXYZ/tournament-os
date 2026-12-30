import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { requestOnDemandStart } from "./onDemand";
import { requestNextSession } from "./series";
import { requestPromotion } from "./waitlist";

// Suspension stops an organization that was approved by mistake or turned
// bad (docs/organization-review.md). `suspensionReason` on the organization
// closes management at once. Its events carry a copy, `suspended`, which the
// shared visibility and entry checks read. Players who already entered keep
// access so they can withdraw.

const BATCH = 64;

export async function setSuspension(
  ctx: MutationCtx,
  {
    organizationId,
    reviewer,
    reason,
  }: {
    organizationId: Id<"organizations">;
    reviewer: string;
    // Undefined reinstates.
    reason: string | undefined;
  },
) {
  const organization = await ctx.db.get("organizations", organizationId);
  if (!organization) throw new Error("Organization not found");
  if (!reviewer.trim()) throw new Error("Enter the reviewer's name");
  if (reason === undefined && organization.suspensionReason === undefined)
    throw new Error("This organization is not suspended");
  const suspensionReason = reason?.trim();
  if (suspensionReason === "")
    throw new Error("Enter a reason to show the organizer");
  await ctx.db.patch("organizations", organizationId, {
    suspensionReason,
    updatedAt: Date.now(),
  });
  await ctx.db.insert("organizationReviews", {
    organizationId,
    name: organization.name,
    decision: suspensionReason === undefined ? "reinstated" : "suspended",
    reviewer: reviewer.trim(),
    reason: suspensionReason,
  });
  for (const table of ["tournaments", "conventions"] as const)
    await copySuspension(ctx, { organizationId, table });
}

// The newest events change with the decision itself, so nobody enters or pays in
// between. Only an organization with more than one batch waits for the rest.
// Copies the organization's current state, not the one that scheduled the
// batch, so overlapping sweeps always settle on the latest decision. No event
// can be missed: creating one needs an operating organization.
export async function copySuspension(
  ctx: MutationCtx,
  {
    organizationId,
    table,
  }: {
    organizationId: Id<"organizations">;
    table: "tournaments" | "conventions";
  },
) {
  const organization = await ctx.db.get("organizations", organizationId);
  if (!organization) return;
  const [from, to] =
    organization.suspensionReason === undefined
      ? ([true, undefined] as const)
      : ([undefined, true] as const);
  let copied: number;
  if (table === "tournaments") {
    const events = await ctx.db
      .query("tournaments")
      .withIndex("by_organizationId_and_suspended", (q) =>
        q.eq("organizationId", organizationId).eq("suspended", from),
      )
      .order("desc")
      .take(BATCH);
    const series = new Set<Id<"eventSeries">>();
    for (const event of events) {
      await ctx.db.patch("tournaments", event._id, { suspended: to });
      if (to) continue;
      // What the event does on its own stopped with it.
      await requestPromotion(ctx, event);
      await requestOnDemandStart(ctx, event);
      if (event.seriesId) series.add(event.seriesId);
    }
    for (const seriesId of series) await requestNextSession(ctx, { seriesId });
    copied = events.length;
  } else {
    const events = await ctx.db
      .query("conventions")
      .withIndex("by_organizationId_and_suspended", (q) =>
        q.eq("organizationId", organizationId).eq("suspended", from),
      )
      .order("desc")
      .take(BATCH);
    for (const event of events)
      await ctx.db.patch("conventions", event._id, { suspended: to });
    copied = events.length;
  }
  if (copied === BATCH)
    await ctx.scheduler.runAfter(
      0,
      internal.organizationReviews.copySuspension,
      { organizationId, table },
    );
}
