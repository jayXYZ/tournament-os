import {
  v,
  type Infer,
  type VObject,
  type PropertyValidators,
} from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import schema from "../schema";
import {
  tournamentRoundTimerValidator,
  matchOutcomeValidator,
  matchResultKindValidator,
  standingValues,
} from "../validators";
import { tournamentClock } from "./clock";
import { detailsMarkdown } from "./eventDetails";
import { seatsTaken } from "./seats";

// Only object tables expose the fields used here. The deliveries validator is a union.
type Tables = typeof schema.tables;
export function storedDoc<Table extends Exclude<keyof Tables, "deliveries">>(
  table: Table,
) {
  return v
    .object<Tables[Table]["validator"]["fields"]>(
      schema.tables[table].validator.fields,
    )
    .extend({ _id: v.id(table), _creationTime: v.number() });
}

// Use the response validator's allowlist to project stored documents. TypeScript
// permits extra fields on a structurally compatible document. Convex rejects
// them at the return boundary. Project before returning so new columns stay private.
// This is shallow. Managed views can use nested schema objects directly, but
// public and participant views must also project nested fields (e.g. timers).
export function project<T extends object, F extends PropertyValidators>(
  view: VObject<T, F>,
  doc: NoInfer<T>,
): T {
  const result = {} as T;
  for (const key of Object.keys(view.fields) as (keyof T)[]) {
    if (Object.hasOwn(doc, key)) result[key] = doc[key];
  }
  return result;
}

// Organizer views deliberately include all current operational fields.
// New columns stay private until explicitly included for each audience.
const managedTournamentFields = storedDoc("tournaments").pick(
  "_id",
  "_creationTime",
  "name",
  "publicCode",
  "organizationId",
  "createdBy",
  "venueId",
  "conventionId",
  "seriesId",
  "visibility",
  "lifecycle",
  "startDate",
  "onDemand",
  "formingFrom",
  "checkInEnabled",
  "checkInMinutes",
  "timeZone",
  "venue",
  "playerCapacity",
  "format",
  "isTestEvent",
  "autoPublishPairings",
  "startingTable",
  "pairingsAudience",
  "standingsAudience",
  "reviewStandings",
  "decklistAudience",
  "decklistPublication",
  "decklistRequired",
  "enforceDecklistLegality",
  "decklistDeadline",
  "decklistRecheck",
  "registrationRequiresApproval",
  "inviteOnly",
  "automaticWaitlist",
  "registrationFields",
  "entryFeeCents",
  "refundDeadline",
  "seed",
  "roundDurationMs",
  "buildDurationMs",
  "registration",
  "registrationOpensAt",
  "registrationClosesAt",
  "reminderMinutes",
  "updatedAt",
);
// The clock belongs to the pairings board and the details to their editor, so
// neither reruns the other queries that return this.
export const managedTournament = managedTournamentFields.extend({
  confirmedRegistrationCount: v.number(),
});
export async function managedTournamentView(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
): Promise<Infer<typeof managedTournament>> {
  return {
    ...project(managedTournamentFields, tournament),
    confirmedRegistrationCount: await seatsTaken(ctx, tournament._id),
  };
}
const runningTimer = tournamentRoundTimerValidator.members[0].pick(
  "kind",
  "roundId",
  "endsAt",
  "durationMs",
  "startedAt",
);
const pausedTimer = tournamentRoundTimerValidator.members[1].pick(
  "kind",
  "roundId",
  "remainingMs",
  "durationMs",
  "startedAt",
);
const tournamentDetails = managedTournamentFields.pick(
  "_id",
  "name",
  "publicCode",
  "visibility",
  "lifecycle",
  "startDate",
  "onDemand",
  "timeZone",
  "venue",
  "playerCapacity",
  "format",
  "isTestEvent",
  "decklistRequired",
  "decklistDeadline",
  "registrationRequiresApproval",
  "inviteOnly",
  "automaticWaitlist",
  "registrationFields",
  "entryFeeCents",
  "refundDeadline",
  "registration",
  "registrationOpensAt",
  "registrationClosesAt",
);
export const publicTournament = tournamentDetails.extend({
  detailsMarkdown: v.optional(v.string()),
  queueBusy: v.optional(v.boolean()),
  // A line still sends this session its players (model/line.ts).
  forming: v.optional(v.literal(true)),
  roundTimer: v.optional(v.union(runningTimer, pausedTimer)),
});
export async function publicTournamentView(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  showTimer: boolean,
): Promise<Infer<typeof publicTournament>> {
  const details = {
    ...project(tournamentDetails, tournament),
    detailsMarkdown: await detailsMarkdown(ctx, tournament._id),
    ...(tournament.formingFrom && { forming: true as const }),
  };
  // No clock runs before the event starts or once it has ended.
  const running = tournament.lifecycle === "in_progress";
  const timer =
    showTimer && running
      ? (await tournamentClock(ctx, tournament._id)).roundTimer
      : undefined;
  if (!timer) return details;
  return {
    ...details,
    roundTimer:
      timer.kind === "running"
        ? project(runningTimer, timer)
        : project(pausedTimer, timer),
  };
}

const managedConventionFields = storedDoc("conventions").pick(
  "_id",
  "_creationTime",
  "name",
  "publicCode",
  "organizationId",
  "createdBy",
  "venueId",
  "visibility",
  "lifecycle",
  "startDate",
  "endDate",
  "timeZone",
  "venue",
  "playerCapacity",
  "isTestEvent",
  "badgeRequiredForChildEvents",
  "registrationRequiresApproval",
  "availableTicketWindows",
  "refundDeadline",
  "updatedAt",
);
export const managedConvention = managedConventionFields.extend({
  confirmedRegistrationCount: v.number(),
});
export async function managedConventionView(
  ctx: QueryCtx,
  convention: Doc<"conventions">,
): Promise<Infer<typeof managedConvention>> {
  return {
    ...project(managedConventionFields, convention),
    confirmedRegistrationCount: await seatsTaken(ctx, convention._id),
  };
}
const publicConventionFields = managedConventionFields.pick(
  "_id",
  "name",
  "publicCode",
  "visibility",
  "lifecycle",
  "startDate",
  "endDate",
  "timeZone",
  "venue",
  "playerCapacity",
  "isTestEvent",
  "badgeRequiredForChildEvents",
  "registrationRequiresApproval",
  "refundDeadline",
);
export const publicConvention = publicConventionFields.extend({
  detailsMarkdown: v.optional(v.string()),
});
export async function publicConventionView(
  ctx: QueryCtx,
  convention: Doc<"conventions">,
): Promise<Infer<typeof publicConvention>> {
  return {
    ...project(publicConventionFields, convention),
    detailsMarkdown: await detailsMarkdown(ctx, convention._id),
  };
}
export const eventSummaryFields = {
  organizationName: v.union(v.string(), v.null()),
  // False until the operator approves the organization's name.
  organizerReviewed: v.boolean(),
  // The operator suspended the organization. Only entrants still see this.
  suspended: v.boolean(),
  registeredCount: v.number(),
};

export const myRegistration = storedDoc("tournamentRegistrations").pick(
  "waitlistTicket",
  "admissionRevision",
  "_id",
  "tournamentStartDate",
  "entryStatus",
  "participationStatus",
  "awaitingReview",
  "playerName",
  "entryFeeExempt",
  "decklistRevision",
);

export const matchHistory = v.array(
  v.object({
    roundNumber: v.number(),
    roundName: v.string(),
    opponentName: v.union(v.string(), v.null()),
    isBye: v.boolean(),
    missedRound: v.optional(v.literal(true)),
    myGameWins: v.union(v.number(), v.null()),
    myGameLosses: v.union(v.number(), v.null()),
    myGameDraws: v.union(v.number(), v.null()),
    result: v.union(v.literal("pending"), matchOutcomeValidator),
    resultKind: v.union(matchResultKindValidator, v.null()),
  }),
);

// Public profile logs must not inherit new participant-only history fields.
export const publicHistoryRow = matchHistory.element.pick(
  "roundNumber",
  "roundName",
  "opponentName",
  "isBye",
  "missedRound",
  "myGameWins",
  "myGameLosses",
  "myGameDraws",
  "result",
);

export const displayedPlayoffStatus = standingValues.fields.playoffStatus;

export const publicStanding = standingValues.extend({
  name: v.union(v.string(), v.null()),
});

export const managedPhase = storedDoc("tournamentPhases").pick(
  "_id",
  "_creationTime",
  "tournamentId",
  "phaseName",
  "phaseType",
  "phaseOrder",
  "phaseStatus",
  "phaseRoundMode",
  "bestOf",
  "phaseTotalRounds",
  "phaseCurrentRound",
  "phaseCutoff",
  "powerPairFinalRound",
  "playerMeeting",
  "playerMeetingStatus",
  "keepDecks",
  "draftStatus",
  "updatedAt",
);
export const managedRound = storedDoc("tournamentRounds").pick(
  "_id",
  "_creationTime",
  "tournamentId",
  "tournamentPhaseId",
  "roundNumber",
  "roundName",
  "roundStatus",
  "pairingsPublishedAt",
  "standingsRelease",
  "pairingRevision",
  "matchSlices",
  "standingsCount",
  "updatedAt",
);
