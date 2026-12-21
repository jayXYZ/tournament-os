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

export const tableSelection = v.object({
  roundId: v.id("tournamentRounds"),
  matchId: v.id("tournamentMatches"),
  table: v.number(),
  pairingRevision: v.number(),
  rewindRevision: v.number(),
});
export const binding = tableSelection.extend({
  phaseId: v.id("tournamentPhases"),
  seatA: v.id("tournamentMatchPlayers"),
  seatB: v.id("tournamentMatchPlayers"),
  registrationA: v.id("tournamentRegistrations"),
  registrationB: v.id("tournamentRegistrations"),
  tableStatusRevision: v.number(),
});

export const permission = v.object({
  appear: v.boolean(),
  showName: v.boolean(),
});
export const observed = v.object({
  lifeA: v.number(),
  lifeB: v.number(),
  winsA: v.number(),
  winsB: v.number(),
  draws: v.number(),
});
export const presentation = v.object({
  cameraLeft: v.id("tournamentMatchPlayers"),
  palette,
  logoId: v.optional(v.id("_storage")),
  nameA: v.boolean(),
  nameB: v.boolean(),
});

const design = presentation.extend({
  assignmentId: v.id("broadcastAssignments"),
});
export const staging = v.union(
  v.object({ kind: v.literal("test") }),
  design.extend({ kind: v.literal("match") }),
);

const approved = design.extend({
  appearanceRevision: v.number(),
  event: v.string(),
  round: v.string(),
});

export const broadcastChoice = v.union(
  v.object({ kind: v.literal("blank") }),
  v.object({ kind: v.literal("test") }),
  approved.extend({ kind: v.literal("match") }),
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

export const assignmentView = v.object({
  assignmentId: v.id("broadcastAssignments"),
  table: v.number(),
  round: v.string(),
  seatA: v.id("tournamentMatchPlayers"),
  seatB: v.id("tournamentMatchPlayers"),
  labelA: v.string(),
  labelB: v.string(),
  permissionA: permission,
  permissionB: permission,
  appearanceRevision: v.number(),
  bestOf: tournamentPhaseBestOfValidator,
  observed,
  trackable: v.boolean(),
});

export const deskGraphic = v.object({
  choice: broadcastChoice,
  graphic: broadcastGraphic,
  assignment: v.union(v.null(), assignmentView),
  issue: v.union(v.null(), v.string()),
});

export const consoleView = v.object({
  logoId: v.optional(v.id("_storage")),
  round: v.union(
    v.null(),
    v.object({
      roundId: v.id("tournamentRounds"),
      label: v.string(),
      published: v.boolean(),
      pairingRevision: v.number(),
      rewindRevision: v.number(),
    }),
  ),
  candidate: v.union(
    v.null(),
    v.object({
      selection: tableSelection,
      valid: v.boolean(),
      labelA: v.string(),
      labelB: v.string(),
    }),
  ),
  preview: deskGraphic,
  program: deskGraphic,
  canConfigure: v.boolean(),
  unavailable: v.union(v.string(), v.null()),
  configuration: configurationVersion,
  draftRevision: v.number(),
  controlRevision: v.number(),
  source: v.union(v.null(), sourceVersion.extend({ sourceKey: v.string() })),
});
