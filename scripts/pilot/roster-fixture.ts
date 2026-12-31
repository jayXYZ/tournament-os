// Copied only into the disposable Convex project.
import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { checkMail } from "./model/invitationMail";
import { getActiveMembership } from "./model/access";

// Capture retains no body. Re-render the current captured delivery in memory
// so the browser can follow its link without a provider or a public lookup.
export const capture = internalMutation({
  args: { id: v.id("personalInvitations"), version: v.number() },
  returns: v.string(),
  handler: async (ctx, { id, version }) => {
    const row = await ctx.db.get(id);
    const delivery = row?.deliveryId && (await ctx.db.get(row.deliveryId));
    if (
      row?.version !== version ||
      delivery?.channel !== "email" ||
      delivery.mode !== "capture" ||
      delivery.state !== "accepted"
    )
      throw Error("Expected current capture");
    const mail = await checkMail(ctx, delivery);
    const link = "https://field.invalid/invitation#" + row.reference;
    if (
      typeof mail === "string" ||
      mail.to !== row.email ||
      !mail.text.endsWith(link) ||
      !mail.html.includes('href="' + link + '"')
    )
      throw Error("Missing invitation link");
    return row.reference;
  },
});

// No organizer UI grants or revokes a second owner.
export const membership = internalMutation({
  args: {
    organizationId: v.id("organizations"),
    userId: v.id("users"),
    active: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, { organizationId, userId, active }) => {
    const user = await ctx.db.get(userId);
    if (user?.tokenIdentifier !== "https://field.invalid|Reviewer")
      throw Error("Unexpected reviewer");
    const member = await getActiveMembership(ctx, organizationId, userId);
    const updatedAt = Date.now();
    if (active && !member) {
      await ctx.db.insert("organizationMemberships", {
        organizationId,
        userId,
        role: "owner",
        status: "active",
        updatedAt,
      });
    } else if (!active && member?.role === "owner") {
      await ctx.db.patch(member._id, { status: "inactive", updatedAt });
    } else throw Error("Unexpected membership");
    return null;
  },
});

export const counts = internalQuery({
  args: {},
  returns: v.object({
    answers: v.number(),
    entries: v.number(),
    orders: v.number(),
  }),
  handler: async (ctx) => ({
    answers: (await ctx.db.query("registrationAnswers").take(5)).length,
    entries: (await ctx.db.query("tournamentRegistrations").take(5)).length,
    orders: (await ctx.db.query("paymentOrders").take(1)).length,
  }),
});
