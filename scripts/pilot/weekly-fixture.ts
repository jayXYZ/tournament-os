// Only installed as fixture.ts in the disposable weekly project.
import { internalMutation, internalQuery } from "./_generated/server";
import { createTournament } from "./model/tournaments";
import { v } from "convex/values";

export const seed = internalMutation({
  args: { tournamentId: v.id("tournaments") },
  handler: async (ctx, { tournamentId }) => {
    const source = await ctx.db.get("tournaments", tournamentId);
    if (!source?.venueId) throw Error("Expected a saved venue");
    const { organizationId, createdBy, venueId, startDate } = source;
    await ctx.db.insert("organizationStripeAccounts", {
      organizationId,
      createdBy,
      stripeAccountId: "acct_weekly_fixture",
      country: "us",
      transfersCapabilityStatus: "active",
      payoutsReady: true,
      updatedAt: Date.now(),
    });
    const reference = crypto.randomUUID();
    await ctx.db.insert("personalInvitations", {
      ownerId: tournamentId,
      reference,
      email: "buyer@field.invalid",
      status: "pending",
      version: 1,
      expiresAt: Date.now() + 3600000,
    });

    // Fill the first city window on the fall copy's viewer day. Only
    // one row matches Standard. Also put a Standard event outside the city.
    for (let i = 0; i < 26; i++) {
      const event = await createTournament(ctx, {
        organizationId,
        venue: i === 25 ? null : venueId,
        name: i === 0 ? "Early Standard" : "Control " + i,
        startDate: startDate + 7 * 86400000 + i * 60000,
        format: i === 0 || i === 25 ? "standard" : "modern",
        playerCapacity: 8,
        isTestEvent: false,
        decklistRequired: false,
        phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
      });
      await ctx.db.patch("tournaments", event.tournamentId, {
        lifecycle: "upcoming",
        registration: "open",
      });
    }
    return reference;
  },
});

// Every table is tiny in this project. Fail on overflow and return only
// event ownership, never the contents of private records.
export const activity = internalQuery({
  args: {},
  handler: async (ctx) => {
    const entries = [];
    for (const table of [
      "tournamentRegistrations",
      "registrationAnswers",
      "eventStaff",
      "personalInvitations",
      "paymentOrders",
      "tournamentDecklists",
      "tournamentRounds",
      "tournamentMatches",
      "matchResultRevisions",
      "roundStandings",
    ] as const) {
      const rows = await ctx.db.query(table).take(10);
      if (rows.length === 10) throw Error("Unexpected fixture size");
      entries.push([
        table,
        rows.map((row) => ("ownerId" in row ? row.ownerId : row.tournamentId)),
      ]);
    }
    return Object.fromEntries(entries);
  },
});
