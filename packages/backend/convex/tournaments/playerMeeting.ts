import { v } from "convex/values";

import {
  DELETED_REGISTRATION_STATUS,
  effectiveRegistrationStatus,
} from "@paper-pairings/shared/registration-status";

import { mutation, query } from "../_generated/server";
import { DATABASE_IO_BATCH_SIZE, mapAsyncInBatches } from "../model/batching";
import { meetingSeats, requirePhase } from "../model/phases";
import { startPlayerMeeting as startPlayerMeetingTransition } from "../model/progression";
import { requireOrganizerAccess } from "../model/tournaments";
import { organizerPlayerName } from "../model/registrations";
import { project, storedDoc } from "../model/views";
import {
  playerMeetingStatusValidator,
  tournamentEntryStatusValidator,
  tournamentParticipationStatusValidator,
} from "../validators";

export const startPlayerMeeting = mutation({
  args: { phaseId: v.id("tournamentPhases") },
  returns: v.id("tournamentPhases"),
  handler: async (ctx, args) => {
    const phase = await requirePhase(ctx, args.phaseId);
    const access = await requireOrganizerAccess(ctx, phase.tournamentId);
    return await startPlayerMeetingTransition(ctx, access, phase);
  },
});

const managedSeat = storedDoc("playerMeetingSeats").pick(
  "_id",
  "_creationTime",
  "tournamentId",
  "tournamentPhaseId",
  "registrationId",
  "playerName",
  "tableNumber",
  "updatedAt",
);

export const listPlayerMeetingSeats = query({
  args: { phaseId: v.id("tournamentPhases") },
  returns: v.object({
    meetingStatus: v.union(playerMeetingStatusValidator, v.null()),
    seats: v.array(
      managedSeat.extend({
        registrationStatus: v.union(
          tournamentEntryStatusValidator,
          tournamentParticipationStatusValidator,
          v.literal("unknown"),
          v.literal(DELETED_REGISTRATION_STATUS),
        ),
      }),
    ),
  }),
  handler: async (ctx, args) => {
    const phase = await requirePhase(ctx, args.phaseId);
    await requireOrganizerAccess(ctx, phase.tournamentId);
    const seats = await meetingSeats(ctx, args.phaseId);
    return {
      meetingStatus: phase.playerMeetingStatus ?? null,
      // Status is joined live so drops (and reinstatements) made during the
      // meeting strike through immediately without touching the seat rows.
      seats: await mapAsyncInBatches(
        seats,
        DATABASE_IO_BATCH_SIZE,
        async (seat) => {
          const registration = await ctx.db.get(
            "tournamentRegistrations",
            seat.registrationId,
          );
          return {
            ...project(managedSeat, seat),
            playerName:
              organizerPlayerName(registration, seat.playerName ?? undefined) ??
              null,
            // A deleted registration is a different situation from a
            // malformed-but-present row (effectiveRegistrationStatus's own
            // fallback) — label it distinctly so the two never collapse into
            // the same value for the client.
            registrationStatus: registration
              ? effectiveRegistrationStatus(registration)
              : DELETED_REGISTRATION_STATUS,
          };
        },
      ),
    };
  },
});
