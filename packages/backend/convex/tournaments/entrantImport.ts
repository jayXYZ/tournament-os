import { v } from "convex/values";
import { mutation, query } from "../_generated/server";
import {
  confirmImport,
  importPreview,
  reviewImport,
} from "../model/entrantImport";
import { requireOrganizerAccess } from "../model/tournaments";

const input = { tournamentId: v.id("tournaments"), csv: v.string() };
export const preview = query({
  args: input,
  returns: importPreview,
  handler: async (ctx, args) => {
    const access = await requireOrganizerAccess(ctx, args.tournamentId);
    return (await reviewImport(ctx, access, args.csv)).preview;
  },
});
export const confirm = mutation({
  args: { ...input, token: v.string(), reason: v.optional(v.string()) },
  returns: v.number(),
  handler: async (ctx, args) => {
    const access = await requireOrganizerAccess(ctx, args.tournamentId);
    return await confirmImport(ctx, access, args);
  },
});
