import type { MutationCtx } from "../_generated/server";
import { mintUniqueCode, normalizeCode } from "./codes";

// Public codes are the human-facing, URL-safe identifiers that keep Convex
// document ids out of URLs. Two kinds live here, in different tables and
// routes, so collisions across them are irrelevant:
//
// - Events (tournaments and conventions) carry a random code (CONTEXT.md
//   "Public Code"). It is the only way to reach an unlisted event, so it must
//   not be guessable from its neighbours the way a counter would be.
// - Users carry a random number. Profile URLs and each player's
//   tiebreakRandom key on it.

// 6 characters × 5 bits = 30 bits, short enough to read aloud or type from a
// poster. Random codes stop anyone counting from one event to the next, but
// they don't hide an unlisted event from random guessing: with N unlisted
// events a guess hits one about once in 2^30 / N tries, and these lookups are
// queries, which can't be rate-limited. Never a secret, then (CONTEXT.md
// "Public Code"); private visibility is the protection. Fixed apart from the
// 10-character invite code so /join/<code> can tell the two apart.
export const PUBLIC_CODE_LENGTH = 6;

// Mints an event public code no row in `table` holds. Both tables index the
// code as by_publicCode, and the lookups that resolve a URL use unique() on
// it, so the check is what keeps those lookups sound.
export async function mintUniquePublicCode(
  ctx: MutationCtx,
  table: "tournaments" | "conventions" | "eventSeries",
): Promise<string> {
  return await mintUniqueCode(PUBLIC_CODE_LENGTH, async (code) => {
    // /join/<code> takes a tournament's or a series' code.
    const tables =
      table === "conventions"
        ? ([table] as const)
        : (["tournaments", "eventSeries"] as const);
    for (const name of tables) {
      const taken = await ctx.db
        .query(name)
        .withIndex("by_publicCode", (q) => q.eq("publicCode", code))
        .first();
      if (taken) return true;
    }
    return false;
  });
}

// Parses an event public code as it arrives from a URL or a keyboard (see
// normalizeCode). Returns the canonical stored form, or null for anything
// that doesn't fit, so callers treat unknown and malformed codes identically.
export function parsePublicCode(value: string) {
  return normalizeCode(value, PUBLIC_CODE_LENGTH);
}

// Nine digits, so a code never starts with a zero and profiles cannot be
// counted through. Random because one counter made accounts created together
// overwrite the same document. With a million accounts one draw in 900 is
// taken.
export async function mintUserPublicCode(ctx: MutationCtx): Promise<number> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const publicCode = 100_000_000 + Math.floor(Math.random() * 900_000_000);
    const taken = await ctx.db
      .query("users")
      .withIndex("by_publicCode", (q) => q.eq("publicCode", publicCode))
      .first();
    if (!taken) return publicCode;
  }
  throw new Error("Could not generate a unique player code");
}

// Parses a user's public code as it arrives from a profile URL. Returns null
// for anything that is not a positive integer with no leading zeros, so
// callers can treat unknown and malformed codes identically.
export function parseUserPublicCode(value: string) {
  if (!/^[1-9]\d*$/.test(value)) {
    return null;
  }
  const publicCode = Number(value);
  if (!Number.isSafeInteger(publicCode)) {
    return null;
  }
  return publicCode;
}
