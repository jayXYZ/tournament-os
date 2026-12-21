import { v, type Infer } from "convex/values";
import { tournamentPhaseBestOfValidator } from "./validators";

export const palette = v.union(
  v.literal("mint"),
  v.literal("sunset"),
  v.literal("mono"),
);

const player = v.object({
  name: v.string(),
  life: v.number(),
  wins: v.number(),
});
const labels = {
  event: v.string(),
  round: v.string(),
  table: v.number(),
  theme: v.object({ palette, logoUrl: v.optional(v.string()) }),
};
const roundClock = v.union(
  v.object({ kind: v.literal("running"), endsAt: v.number() }),
  v.object({ kind: v.literal("paused"), remainingMs: v.number() }),
);

// The entire anonymous surface. Keep this independent of stored documents,
// even when the private producer view needs a superset of the same fields.
export const broadcastGraphic = v.union(
  v.object({ kind: v.literal("blank") }),
  v.object({ kind: v.literal("test") }),
  v.object({
    kind: v.literal("match"),
    ...labels,
    bestOf: tournamentPhaseBestOfValidator,
    left: player,
    right: player,
    draws: v.number(),
    clock: v.optional(roundClock),
  }),
  v.object({
    kind: v.literal("result"),
    ...labels,
    left: v.string(),
    right: v.string(),
    outcome: v.union(
      v.object({
        kind: v.literal("played"),
        leftWins: v.number(),
        rightWins: v.number(),
        draws: v.number(),
      }),
      v.object({ kind: v.literal("complete") }),
    ),
  }),
);
export type BroadcastGraphic = Infer<typeof broadcastGraphic>;

export const broadcastChoice = v.union(
  v.object({ kind: v.literal("blank") }),
  v.object({ kind: v.literal("test") }),
);

export const configurationVersion = v.union(
  v.null(),
  v.object({
    productionId: v.id("broadcastProductions"),
    generation: v.number(),
  }),
);

export const sourceVersion = v.object({
  sourceId: v.id("broadcastSources"),
  programRevision: v.number(),
});

export const consoleView = v.object({
  canConfigure: v.boolean(),
  unavailable: v.union(v.string(), v.null()),
  configuration: configurationVersion,
  draftRevision: v.number(),
  controlRevision: v.number(),
  source: v.union(v.null(), sourceVersion.extend({ sourceKey: v.string() })),
});
