import { v } from "convex/values";

import {
  DELETED_REGISTRATION_STATUS,
  effectiveRegistrationStatus,
} from "@paper-pairings/shared/registration-status";

import { internalMutation, mutation, query } from "../_generated/server";
import type { MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { DATABASE_IO_BATCH_SIZE, mapAsyncInBatches } from "../model/batching";
import { drainDraftSeats as drainSeats, draftSeats } from "../model/draft";
import { requirePhase } from "../model/phases";
import * as progression from "../model/progression";
import { organizerPlayerName } from "../model/registrations";
import { requireOrganizerAccess } from "../model/tournaments";
import {
  draftStatusValidator,
  tournamentEntryStatusValidator,
  tournamentParticipationStatusValidator,
} from "../validators";

// Thin adapters over model/progression.ts, which owns a draft's transitions.

const phaseArgs = { phaseId: v.id("tournamentPhases") };

async function phaseAccess(ctx: MutationCtx, phaseId: Id<"tournamentPhases">) {
  const phase = await requirePhase(ctx, phaseId);
  return {
    phase,
    access: await requireOrganizerAccess(ctx, phase.tournamentId),
  };
}

export const startDraft = mutation({
  args: phaseArgs,
  returns: v.id("tournamentPhases"),
  handler: async (ctx, args) => {
    const { access, phase } = await phaseAccess(ctx, args.phaseId);
    return await progression.startDraft(ctx, access, phase);
  },
});

export const startDeckBuilding = mutation({
  args: phaseArgs,
  returns: v.id("tournamentPhases"),
  handler: async (ctx, args) => {
    const { access, phase } = await phaseAccess(ctx, args.phaseId);
    return await progression.startDeckBuilding(ctx, access, phase);
  },
});

export const undoDraft = mutation({
  // The tournament's progressionRevision as the organizer saw it, so a late
  // request cannot remove a draft seated since.
  args: { ...phaseArgs, expectedRevision: v.number() },
  returns: v.id("tournamentPhases"),
  handler: async (ctx, args) => {
    const { access, phase } = await phaseAccess(ctx, args.phaseId);
    return await progression.undoDraft(
      ctx,
      access,
      phase,
      args.expectedRevision,
    );
  },
});

export const drainDraftSeats = internalMutation({
  args: { ...phaseArgs, seating: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await drainSeats(ctx, args);
    return null;
  },
});

export const listDraftSeats = query({
  args: phaseArgs,
  returns: v.object({
    draftStatus: v.union(draftStatusValidator, v.null()),
    seats: v.array(
      v.object({
        _id: v.id("draftSeats"),
        registrationId: v.id("tournamentRegistrations"),
        podNumber: v.number(),
        seatNumber: v.number(),
        playerName: v.union(v.string(), v.null()),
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
    return {
      draftStatus: phase.draftStatus ?? null,
      seats: await mapAsyncInBatches(
        await draftSeats(ctx, phase),
        DATABASE_IO_BATCH_SIZE,
        async ({ _id, registrationId, podNumber, seatNumber }) => {
          const registration = await ctx.db.get(
            "tournamentRegistrations",
            registrationId,
          );
          return {
            _id,
            registrationId,
            podNumber,
            seatNumber,
            playerName: organizerPlayerName(registration) ?? null,
            registrationStatus: registration
              ? effectiveRegistrationStatus(registration)
              : DELETED_REGISTRATION_STATUS,
          };
        },
      ),
    };
  },
});
