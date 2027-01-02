import { v } from "convex/values";
import {
  matchResultKindValidator,
  tournamentParticipationStatusValidator,
  tournamentRoundTimerValidator,
} from "./validators";

export const ownerId = v.union(
  v.id("tournaments"),
  v.id("conventions"),
  v.id("organizations"),
);
const entry = v.union(
  v.id("tournamentRegistrations"),
  v.id("conventionRegistrations"),
);
const roundId = v.id("tournamentRounds");
const matchId = v.id("tournamentMatches");

// Allowlist only. Neither an audit payload nor a provider request belongs here.
export const fact = v.union(
  v.object({
    kind: v.union(
      v.literal("invitation_revoked"),
      v.literal("invitation_role_changed"),
    ),
    invitationId: v.union(
      v.id("organizationInvitations"),
      v.id("personalInvitations"),
    ),
  }),
  v.object({
    kind: v.literal("invitation_requested"),
    operation: v.union(
      v.literal("issue"),
      v.literal("resend"),
      v.literal("replace"),
    ),
    invitationId: v.union(
      v.id("organizationInvitations"),
      v.id("personalInvitations"),
    ),
  }),
  v.object({
    kind: v.union(
      v.literal("applied"),
      v.literal("approved"),
      v.literal("rejected"),
      v.literal("waitlisted"),
      v.literal("confirmed"),
      v.literal("withdrawn"),
      v.literal("checkout_closed"),
      v.literal("removed"),
      v.literal("late_entry"),
    ),
    registrationId: entry,
  }),
  v.object({
    kind: v.literal("payment_requested"),
    registrationId: entry,
    orderId: v.id("paymentOrders"),
  }),
  v.object({
    kind: v.literal("participation_changed"),
    registrationId: v.id("tournamentRegistrations"),
    status: tournamentParticipationStatusValidator,
  }),
  v.object({
    kind: v.union(
      v.literal("registration_closed"),
      v.literal("tournament_completed"),
      v.literal("tournament_cancelled"),
    ),
  }),
  v.object({
    kind: v.union(
      v.literal("tournament_started"),
      v.literal("pairings_generated"),
      v.literal("round_completed"),
      v.literal("round_started"),
    ),
    roundId,
  }),
  v.object({
    kind: v.literal("check_in_started"),
    registrationIds: v.array(v.id("tournamentRegistrations")),
    deadline: v.number(),
  }),
  v.object({
    kind: v.literal("round_rewound"),
    roundId,
    reopenedRoundId: v.optional(roundId),
  }),
  v.object({
    kind: v.literal("pairings_published"),
    roundId,
    release: v.union(
      v.literal("manual"),
      v.literal("automatic"),
      v.literal("completion"),
    ),
  }),
  v.object({
    kind: v.literal("timer_changed"),
    roundId,
    operation: v.union(
      v.literal("started"),
      v.literal("paused"),
      v.literal("resumed"),
      v.literal("adjusted"),
      v.literal("cleared"),
    ),
    timer: v.union(tournamentRoundTimerValidator, v.null()),
  }),
  v.object({
    kind: v.literal("reminder_schedule_changed"),
    minutes: v.union(v.number(), v.null()),
    roundId: v.optional(roundId),
  }),
  v.object({ kind: v.literal("duration_changed"), durationMs: v.number() }),
  v.object({
    kind: v.literal("extension_changed"),
    roundId,
    matchId,
    extensionMs: v.union(v.number(), v.null()),
  }),
  v.object({
    kind: v.union(v.literal("table_empty"), v.literal("table_reopened")),
    roundId,
    matchId,
  }),
  v.object({
    kind: v.literal("reminder_due"),
    roundId,
    matchId,
    deadline: v.number(),
    schedule: v.optional(v.string()),
  }),
  v.object({
    kind: v.literal("result_recorded"),
    roundId,
    matchId,
    revisionId: v.id("matchResultRevisions"),
    previousRevisionId: v.optional(v.id("matchResultRevisions")),
    resultKind: matchResultKindValidator,
  }),
);

export const outcome = v.union(
  v.literal("accepted"),
  v.literal("temporary"),
  v.literal("permanent"),
  v.literal("uncertain"),
);
export const confirmation = v.union(
  v.literal("confirmed"),
  v.literal("undeliverable"),
);
export const suppression = v.union(
  v.literal("expired"),
  v.literal("access"),
  v.literal("assignment"),
  v.literal("finished"),
  v.literal("destination"),
  v.literal("preferences"),
  v.literal("schedule"),
);
export const state = v.union(
  v.literal("ready"),
  v.literal("leased"),
  v.literal("sending"),
  v.literal("accepted"),
  v.literal("failed"),
  v.literal("suppressed"),
  v.literal("parked"),
);
