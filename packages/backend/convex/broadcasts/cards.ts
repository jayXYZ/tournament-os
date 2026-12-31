import { type Infer, v } from "convex/values";

import { internal } from "../_generated/api";
import {
  action,
  internalMutation,
  mutation,
  query,
} from "../_generated/server";
import * as cards from "../model/broadcastCards";
import { requireBroadcast } from "../model/broadcasts";
import { userError } from "../model/errors";
import { fetchPrintings } from "../model/scryfall";
import { enforceRateLimit, rateLimiter } from "../rateLimits";
import { cardFaceValidator, cardPrintingValidator } from "../validators";

// The desk's controls for the card overlay, and what the deck overlays show.

const PRINTINGS_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export const list = query({
  args: { broadcastId: v.id("broadcasts") },
  returns: cards.deskCardsValidator,
  handler: async (ctx, { broadcastId }) => {
    const broadcast = await requireBroadcast(ctx, broadcastId);
    return await cards.deskCards(ctx, broadcast);
  },
});

// Separate, so neither a life tap nor choosing a card reads the decks again.
export const decks = query({
  args: { broadcastId: v.id("broadcasts") },
  returns: cards.deskDecksValidator,
  handler: async (ctx, { broadcastId }) => {
    const broadcast = await requireBroadcast(ctx, broadcastId);
    return await cards.deskDecks(ctx, broadcast);
  },
});

export const set = mutation({
  args: {
    outputId: v.id("broadcastOutputs"),
    tournamentId: v.union(v.id("tournaments"), v.null()),
    card: v.union(
      v.null(),
      v.object({
        name: v.string(),
        printingId: v.union(v.string(), v.null()),
        face: cardFaceValidator,
      }),
    ),
    replaces: v.union(v.string(), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await cards.setCard(ctx, args);
    return null;
  },
});

const lookupValidator = v.object({
  name: v.string(),
  // What is already saved, and whether it is recent enough to use as it is.
  saved: v.union(v.null(), v.array(cardPrintingValidator)),
  recent: v.boolean(),
  allowed: v.boolean(),
});

export const startLookup = internalMutation({
  args: { broadcastId: v.id("broadcasts"), name: v.string() },
  returns: lookupValidator,
  handler: async (ctx, { broadcastId, name }) => {
    await requireBroadcast(ctx, broadcastId);
    const [cardName] = await cards.requireCard(ctx, name);
    const saved = await cards.cachedPrintings(ctx, cardName);
    const recent =
      saved !== null && Date.now() - saved.fetchedAt < PRINTINGS_MAX_AGE_MS;
    if (!recent) await enforceRateLimit(ctx, "cardPrintings");
    return {
      name: cardName,
      saved: saved?.printings ?? null,
      recent,
      allowed: recent || (await rateLimiter.limit(ctx, "scryfallSearch")).ok,
    };
  },
});

export const finishLookup = internalMutation({
  args: { name: v.string(), printings: v.array(cardPrintingValidator) },
  returns: v.null(),
  handler: async (ctx, { name, printings }) => {
    await cards.savePrintings(ctx, name, printings);
    return null;
  },
});

// The newest printings of one card.
export const printings = action({
  args: { broadcastId: v.id("broadcasts"), name: v.string() },
  returns: v.array(cardPrintingValidator),
  handler: async (
    ctx,
    args,
  ): Promise<Infer<typeof cardPrintingValidator>[]> => {
    const lookup: Infer<typeof lookupValidator> = await ctx.runMutation(
      internal.broadcasts.cards.startLookup,
      args,
    );
    if (lookup.saved && lookup.recent) return lookup.saved;
    const found = lookup.allowed ? await fetchPrintings(lookup.name) : null;
    if (found?.length) {
      await ctx.runMutation(internal.broadcasts.cards.finishLookup, {
        name: lookup.name,
        printings: found,
      });
      return found;
    }
    if (lookup.saved) return lookup.saved;
    throw userError(
      "No other printings were found. Wait a moment, then try again.",
    );
  },
});
