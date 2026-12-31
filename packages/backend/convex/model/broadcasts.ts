import type { Infer } from "convex/values";

import { DEFAULT_BEST_OF } from "@paper-pairings/shared/match-structure";
import {
  canRunBroadcast,
  MAX_BROADCASTS_PER_ORGANIZATION,
} from "@paper-pairings/shared/organizer-utils";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { broadcastCommentatorValidator } from "../validators";
import { requireActiveMembership } from "./access";
import { mintUniqueCode } from "./codes";
import { userError } from "./errors";
import { requireOrganizerAccess } from "./tournaments";

// Broadcasts (CONTEXT.md "Broadcast", ADR 0005): an organization's outputs and
// feature tables, and the one tournament they currently show, if any.
// model/manualEvent.ts owns what is typed in without one,
// model/featureTables.ts what happens on a table,
// model/tableTrackers.ts the device beside it, model/broadcastScreens.ts the
// standings and bracket, model/broadcastCards.ts cards and decks,
// model/broadcastLooks.ts themes and templates, and model/broadcastOutputs.ts
// what OBS receives.

const MOVED = "This broadcast's event just changed. Check it and try again.";
export const MAX_COMMENTATORS = 4;
const FEATURE_TABLE_LABELS = ["Table A", "Table B"];
// Room for later kinds. Creation is the only writer today.
const MAX_FEATURE_TABLES = 8;
const MAX_OUTPUTS = 32;
export const MAX_OVERLAY_TEXT_LENGTH = 80;

// 100 bits. A query cannot be rate limited, so an output code must hold up
// against unlimited guesses, unlike an invite code someone reads aloud.
export const OUTPUT_CODE_LENGTH = 20;

export async function requireBroadcastPermission(
  ctx: QueryCtx,
  organizationId: Id<"organizations">,
) {
  const access = await requireActiveMembership(ctx, organizationId);
  if (!canRunBroadcast(access.membership.role)) throw new Error("Unauthorized");
  return access;
}

export async function requireBroadcast(
  ctx: QueryCtx,
  broadcastId: Id<"broadcasts">,
) {
  const broadcast = await ctx.db.get("broadcasts", broadcastId);
  if (!broadcast) throw new Error("Broadcast not found");
  await requireBroadcastPermission(ctx, broadcast.organizationId);
  return broadcast;
}

export async function requireOutput(
  ctx: QueryCtx,
  outputId: Id<"broadcastOutputs">,
) {
  const output = await ctx.db.get("broadcastOutputs", outputId);
  if (!output) throw new Error("Output not found");
  await requireBroadcast(ctx, output.broadcastId);
  return output;
}

export async function broadcastTables(
  ctx: QueryCtx,
  broadcastId: Id<"broadcasts">,
) {
  return await ctx.db
    .query("featureTables")
    .withIndex("by_broadcastId", (q) => q.eq("broadcastId", broadcastId))
    .take(MAX_FEATURE_TABLES);
}

export async function broadcastOutputs(
  ctx: QueryCtx,
  broadcastId: Id<"broadcasts">,
) {
  return await ctx.db
    .query("broadcastOutputs")
    .withIndex("by_broadcastId", (q) => q.eq("broadcastId", broadcastId))
    .take(MAX_OUTPUTS);
}

export async function organizationBroadcasts(
  ctx: QueryCtx,
  organizationId: Id<"organizations">,
) {
  return await ctx.db
    .query("broadcasts")
    .withIndex("by_organizationId", (q) =>
      q.eq("organizationId", organizationId),
    )
    .take(MAX_BROADCASTS_PER_ORGANIZATION);
}

async function broadcastsForTournament(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
) {
  return await ctx.db
    .query("broadcasts")
    .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
    .take(MAX_BROADCASTS_PER_ORGANIZATION);
}

export function cleanLabel(value: string, label: string, max = 60) {
  const text = value.trim();
  if (!text) throw userError(`${label} cannot be blank`);
  if (text.length > max)
    throw userError(`${label} must be ${max} characters or fewer`);
  return text;
}

// Text a producer types for the overlays. Blank hides it.
export function cleanOverlayText(value: string) {
  const text = value.trim();
  if (text.length > MAX_OVERLAY_TEXT_LENGTH)
    throw userError(
      `Overlay text must be ${MAX_OVERLAY_TEXT_LENGTH} characters or fewer`,
    );
  return text;
}

async function mintOutputCode(ctx: MutationCtx) {
  return await mintUniqueCode(OUTPUT_CODE_LENGTH, async (code) => {
    const taken = await ctx.db
      .query("broadcastOutputs")
      .withIndex("by_code", (q) => q.eq("code", code))
      .unique();
    return taken !== null;
  });
}

// Every broadcast starts with two feature tables, because larger shows film
// two matches at once, and one output for each thing it can show.
export async function createBroadcast(
  ctx: MutationCtx,
  organizationId: Id<"organizations">,
  name: string,
) {
  const existing = await organizationBroadcasts(ctx, organizationId);
  if (existing.length >= MAX_BROADCASTS_PER_ORGANIZATION)
    throw userError(
      `An organization can have ${MAX_BROADCASTS_PER_ORGANIZATION} broadcasts. Delete one first.`,
    );
  const updatedAt = Date.now();
  const broadcastId = await ctx.db.insert("broadcasts", {
    organizationId,
    name: cleanLabel(name, "Name"),
    commentators: [],
    updatedAt,
  });
  const contents: Pick<Doc<"broadcastOutputs">, "label" | "content">[] = [];
  for (const label of FEATURE_TABLE_LABELS) {
    const featureTableId = await ctx.db.insert("featureTables", {
      broadcastId,
      label,
      assignment: null,
      assignmentRevision: 0,
      updatedAt,
    });
    contents.push({
      label: `${label} match`,
      content: { kind: "match", featureTableId },
    });
    for (const side of ["left", "right"] as const)
      contents.push({
        label: `${label} ${side} deck`,
        content: { kind: "deck", featureTableId, side },
      });
  }
  const pages = { page: 1, timed: null };
  contents.push(
    { label: "Round clock", content: { kind: "timer" } },
    {
      label: "Commentary bar",
      content: { kind: "commentary", layout: "bar" },
    },
    {
      label: "Commentary nameplates",
      content: { kind: "commentary", layout: "nameplates" },
    },
    {
      label: "Standings",
      content: { kind: "standings", showDecks: true, ...pages },
    },
    { label: "Bracket", content: { kind: "bracket", ...pages } },
    { label: "Card", content: { kind: "card", card: null } },
  );
  for (const output of contents)
    await ctx.db.insert("broadcastOutputs", {
      ...output,
      broadcastId,
      code: await mintOutputCode(ctx),
      palette: "dark",
      updatedAt,
    });
  return broadcastId;
}

export async function renameBroadcast(
  ctx: MutationCtx,
  broadcast: Doc<"broadcasts">,
  name: string,
) {
  await ctx.db.patch("broadcasts", broadcast._id, {
    name: cleanLabel(name, "Name"),
    updatedAt: Date.now(),
  });
}

// A change names the event the producer was on, or null for none, so a late
// one never lands on the broadcast's next event.
export function requireSameEvent(
  broadcast: Doc<"broadcasts"> | null,
  tournamentId: Id<"tournaments"> | null,
) {
  if ((broadcast?.tournamentId ?? null) !== tournamentId)
    throw userError(MOVED);
}

// Whether choosing an event or deleting the broadcast would lose anything
// typed in. Typed players need no event name, so the tables count too.
export async function manualEventInUse(
  ctx: QueryCtx,
  { _id, manualEvent, tournamentId }: Doc<"broadcasts">,
) {
  if (tournamentId) return false;
  if (manualEvent) {
    const { bestOf, name, round, timer } = manualEvent;
    if (name || round || timer || bestOf !== DEFAULT_BEST_OF) return true;
  }
  const tables = await broadcastTables(ctx, _id);
  return tables.some(({ assignment }) => assignment !== null);
}

// Refuses to discard what another producer typed in after this one looked.
export async function requireManualEventSeen(
  ctx: QueryCtx,
  broadcast: Doc<"broadcasts">,
  discardManualEvent: boolean | undefined,
) {
  if (!discardManualEvent && (await manualEventInUse(ctx, broadcast)))
    throw userError(
      "Someone just typed in an event on this broadcast. Check it and try again.",
    );
}

export async function setCommentators(
  ctx: MutationCtx,
  broadcast: Doc<"broadcasts">,
  tournamentId: Id<"tournaments"> | null,
  entered: Infer<typeof broadcastCommentatorValidator>[],
) {
  requireSameEvent(broadcast, tournamentId);
  const commentators = entered.flatMap(({ detail, name }) => {
    if (!name.trim() && !detail?.trim()) return [];
    return [
      {
        name: cleanLabel(name, "Commentator"),
        ...(detail?.trim() && {
          detail: cleanLabel(detail, "The line under a name"),
        }),
      },
    ];
  });
  if (commentators.length > MAX_COMMENTATORS)
    throw userError(`Add up to ${MAX_COMMENTATORS} commentators`);
  await ctx.db.patch("broadcasts", broadcast._id, {
    commentators,
    updatedAt: Date.now(),
  });
}

export async function replaceOutputCode(
  ctx: MutationCtx,
  output: Doc<"broadcastOutputs">,
  code: string,
) {
  // A second press would kill the link someone just pasted into OBS.
  if (output.code !== code)
    throw userError("This link was already replaced. Copy the new one.");
  await ctx.db.patch("broadcastOutputs", output._id, {
    code: await mintOutputCode(ctx),
    updatedAt: Date.now(),
  });
  // The old source is still open somewhere. The new one has not connected.
  await deleteConnection(ctx, output._id);
}

export async function liveGameFor(
  ctx: QueryCtx,
  featureTableId: Id<"featureTables">,
) {
  return await ctx.db
    .query("liveGames")
    .withIndex("by_featureTableId", (q) =>
      q.eq("featureTableId", featureTableId),
    )
    .unique();
}

// Empties one table and returns how many documents it wrote.
export async function clearTable(
  ctx: MutationCtx,
  table: Doc<"featureTables">,
) {
  let writes = 0;
  const live = await liveGameFor(ctx, table._id);
  if (live) {
    await ctx.db.delete("liveGames", live._id);
    writes += 1;
  }
  if (table.assignment) {
    await ctx.db.patch("featureTables", table._id, {
      assignment: null,
      assignmentRevision: table.assignmentRevision + 1,
      updatedAt: Date.now(),
    });
    writes += 1;
  }
  return writes;
}

async function clearTables(ctx: MutationCtx, broadcastId: Id<"broadcasts">) {
  let writes = 0;
  for (const table of await broadcastTables(ctx, broadcastId))
    writes += await clearTable(ctx, table);
  return writes;
}

// Leaves nothing the producer chose for one event on screen at the next.
async function resetOutputs(ctx: MutationCtx, broadcastId: Id<"broadcasts">) {
  let writes = 0;
  for (const { _id, content } of await broadcastOutputs(ctx, broadcastId)) {
    const next =
      "page" in content && (content.page !== 1 || content.timed)
        ? { ...content, page: 1, timed: null }
        : content.kind === "card" && content.card
          ? { ...content, card: null }
          : null;
    if (!next) continue;
    await ctx.db.patch("broadcastOutputs", _id, {
      content: next,
      updatedAt: Date.now(),
    });
    writes += 1;
  }
  return writes;
}

// Points a broadcast at another tournament, or at none. Either way it clears
// both tables and anything typed in without an event, so it names the
// tournament the producer saw and whether they saw anything typed in. A press
// made before someone else moved or used the broadcast is refused.
export async function followTournament(
  ctx: MutationCtx,
  broadcast: Doc<"broadcasts">,
  tournamentId: Id<"tournaments"> | null,
  expectedTournamentId: Id<"tournaments"> | null,
  discardManualEvent?: boolean,
) {
  const current = broadcast.tournamentId ?? null;
  if (current === tournamentId) return;
  requireSameEvent(broadcast, expectedTournamentId);
  await requireManualEventSeen(ctx, broadcast, discardManualEvent);
  if (tournamentId) {
    const { tournament } = await requireOrganizerAccess(ctx, tournamentId);
    if (tournament.organizationId !== broadcast.organizationId)
      throw new Error("Unauthorized");
    if (tournament.format === "registration only")
      throw userError("A registration-only event has no matches to show");
  }
  await clearTables(ctx, broadcast._id);
  // A card put up without an event was not chosen for one, so it stays.
  if (current) await resetOutputs(ctx, broadcast._id);
  await ctx.db.patch("broadcasts", broadcast._id, {
    tournamentId: tournamentId ?? undefined,
    manualEvent: undefined,
    updatedAt: Date.now(),
  });
}

// Runs before a tournament's matches are deleted. A reset keeps the broadcast
// on the event, whose id survives. Returns the documents written, for the
// caller's budget. Later passes find nothing left to do.
export async function releaseBroadcasts(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
) {
  const tournament = await ctx.db.get("tournaments", tournamentId);
  const deleting = tournament?.pendingCleanup === "delete";
  let writes = 0;
  for (const broadcast of await broadcastsForTournament(ctx, tournamentId)) {
    writes += await clearTables(ctx, broadcast._id);
    if (deleting) {
      writes += await resetOutputs(ctx, broadcast._id);
      await ctx.db.patch("broadcasts", broadcast._id, {
        tournamentId: undefined,
        updatedAt: Date.now(),
      });
      writes += 1;
    }
  }
  return writes;
}

export async function trackerFor(
  ctx: QueryCtx,
  featureTableId: Id<"featureTables">,
) {
  return await ctx.db
    .query("tableTrackers")
    .withIndex("by_featureTableId", (q) =>
      q.eq("featureTableId", featureTableId),
    )
    .unique();
}

export async function connectionFor(
  ctx: QueryCtx,
  outputId: Id<"broadcastOutputs">,
) {
  return await ctx.db
    .query("broadcastConnections")
    .withIndex("by_outputId", (q) => q.eq("outputId", outputId))
    .unique();
}

async function deleteConnection(
  ctx: MutationCtx,
  outputId: Id<"broadcastOutputs">,
) {
  const connection = await connectionFor(ctx, outputId);
  if (connection) await ctx.db.delete("broadcastConnections", connection._id);
}

export async function deleteBroadcast(
  ctx: MutationCtx,
  broadcast: Doc<"broadcasts">,
) {
  await clearTables(ctx, broadcast._id);
  for (const table of await broadcastTables(ctx, broadcast._id)) {
    const tracker = await trackerFor(ctx, table._id);
    if (tracker) await ctx.db.delete("tableTrackers", tracker._id);
    await ctx.db.delete("featureTables", table._id);
  }
  for (const output of await broadcastOutputs(ctx, broadcast._id)) {
    await deleteConnection(ctx, output._id);
    await ctx.db.delete("broadcastOutputs", output._id);
  }
  await ctx.db.delete("broadcasts", broadcast._id);
}
