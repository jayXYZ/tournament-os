// Copied only into the temporary Convex project by run.mjs.
import { internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import {
  fixtureRelease,
  fixtureRows,
} from "../../../packages/shared/src/decklist.fixture";
import { cardEntries } from "./model/scryfall";

export const seed = internalMutation({
  args: {
    tournamentId: v.id("tournaments"),
    ids: v.array(v.id("tournamentRegistrations")),
  },
  handler: async (ctx, { tournamentId, ids }) => {
    // Late admission needs only the new guest's fixed tiebreak.
    if (ids.length === 17) {
      await ctx.db.patch(ids[16], { tiebreakRandom: 84 });
      return;
    }
    if (ids.length !== 16) throw Error("Expected the opening field");
    await ctx.db.patch(tournamentId, { seed: 1 });
    for (const [i, id] of ids.entries())
      await ctx.db.patch(id, {
        tiebreakRandom: 100 - (i === 0 ? 6 : i === 6 ? 0 : i),
      });

    await ctx.db.insert("cardReleases", {
      version: fixtureRelease.version,
      generation: 1,
      source: "fixture",
      counts: [],
      updatedAt: Date.now(),
    });
    for (const entry of cardEntries(fixtureRows))
      await ctx.db.insert("cardEntries", { ...entry, generation: 1 });
  },
});
export const remove = internalMutation({
  args: {
    organizationId: v.id("organizations"),
    membershipId: v.id("organizationMemberships"),
  },
  handler: async (ctx, { organizationId, membershipId }) => {
    const member = await ctx.db.get(membershipId);
    if (
      member?.organizationId !== organizationId ||
      member.role !== "staff" ||
      member.status !== "active"
    )
      throw Error("Unexpected membership");
    const user = await ctx.db.get(member.userId);
    if (user?.tokenIdentifier !== "https://field.invalid|StaffB")
      throw Error("Unexpected actor");
    await ctx.db.delete(membershipId);
  },
});
export const counts = internalQuery({
  args: {},
  handler: async (ctx) => [
    (await ctx.db.query("conductEntries").take(10)).length,
    (await ctx.db.query("conductAccess").take(20)).length,
  ],
});
