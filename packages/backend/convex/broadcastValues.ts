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
const seat = v.id("tournamentMatchPlayers");
export const staffContext = v.object({
  kind: v.literal("staff"),
  link: v.string(),
});
export const controllerContext = v.union(
  staffContext,
  v.object({ kind: v.literal("desk"), tournamentId: v.id("tournaments") }),
);
export const writer = v.union(
  v.object({
    kind: v.literal("coverage"),
    userId: v.id("users"),
    staffId: v.id("eventStaff"),
    token: v.string(),
  }),
  v.object({
    kind: v.literal("desk"),
    userId: v.id("users"),
    membershipId: v.id("organizationMemberships"),
    membershipVersion: v.number(),
    token: v.string(),
  }),
);
export const operation = v.union(
  v.object({ kind: v.literal("life"), seatId: seat, delta: v.number() }),
  v.object({ kind: v.literal("win"), seatId: seat }),
  v.object({ kind: v.literal("draw") }),
  v.object({ kind: v.literal("undo") }),
  v.object({ kind: v.literal("correct"), values: observed }),
  v.object({
    kind: v.literal("orient"),
    seatId: seat,
    orientationRevision: v.number(),
  }),
);
export const observationVersion = v.object({
  observationRevision: v.number(),
  gameGeneration: v.number(),
});
export const acknowledgement = observationVersion.extend({
  commandId: v.string(),
});
export const controlVersion = v.object({
  assignmentId: v.id("broadcastAssignments"),
  controlRevision: v.number(),
  writerGeneration: v.number(),
});
export const claim = controlVersion.extend({ writerToken: v.string() });
export const command = claim.extend({
  ...acknowledgement.fields,
  operation,
  context: controllerContext,
});
export const undoKind = v.union(
  v.literal("life"),
  v.literal("win"),
  v.literal("draw"),
  v.literal("correct"),
);
export const controllerView = controlVersion.extend({
  ...observationVersion.fields,
  event: v.string(),
  round: v.string(),
  table: v.number(),
  bestOf: tournamentPhaseBestOfValidator,
  seatA: seat,
  seatB: seat,
  labelA: v.string(),
  labelB: v.string(),
  observed,
  canUndo: v.boolean(),
  undoKind: v.optional(undoKind),
  claimed: v.boolean(),
  orientationRevision: v.number(),
  cameraLeft: v.optional(seat),
  proposedLeft: v.optional(seat),
  lastAcknowledgement: v.optional(acknowledgement),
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
const resultPin = {
  kind: v.literal("result"),
  resultRevisionId: v.id("matchResultRevisions"),
};
export const officialResult = v.union(
  v.object({
    kind: v.literal("played"),
    resultRevisionId: resultPin.resultRevisionId,
    winsA: v.number(),
    winsB: v.number(),
    draws: v.number(),
  }),
  v.object({
    kind: v.literal("complete"),
    resultRevisionId: resultPin.resultRevisionId,
  }),
);
export const staging = v.union(
  v.object({ kind: v.literal("test") }),
  design.extend({ kind: v.literal("match") }),
  design.extend(resultPin),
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
  approved.extend(resultPin),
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
  presentation,
  official: v.union(v.null(), officialResult),
  discrepancy: v.boolean(),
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
  control: v.union(
    v.null(),
    v.object({
      assignmentId: v.id("broadcastAssignments"),
      assignment: v.union(v.null(), assignmentView),
      status: v.union(
        v.literal("granted"),
        v.literal("active"),
        v.literal("unavailable"),
      ),
      role: v.union(v.literal("desk"), v.literal("coverage")),
      operatorName: v.optional(v.string()),
      staffId: v.optional(v.id("eventStaff")),
      proposedLeft: v.optional(seat),
    }),
  ),
  source: v.union(v.null(), sourceVersion.extend({ sourceKey: v.string() })),
});
