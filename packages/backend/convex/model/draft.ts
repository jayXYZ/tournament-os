import { phaseDrafts, podSizes } from "@paper-pairings/shared/draft";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { phasesInOrder, selectCurrentPhase } from "./phases";
import { createSeededRandom, pairingSeed, seededShuffle } from "./random";
import { MAX_TOURNAMENT_PLAYERS, organizerPlayerName } from "./registrations";

// Draft pods and seats (CONTEXT.md "Draft"). Seating is the draft's whole
// competitive footprint: the pairing engine (model/pairing.ts) reads these
// rows to keep play inside each pod and to pair the first round by seat.

export type DraftSeat = Pick<
  Doc<"draftSeats">,
  "registrationId" | "podNumber" | "seatNumber"
>;

// Pods and seats are random (MTR 7.6), drawn from the tournament's seed so an
// identical field always gets identical seats and the draw can be audited. A
// first draft shuffles the whole field. A later one arrives in standings
// order and is cut into pods first, so players with similar records draft
// together: play stays inside the pod, and only this keeps it close.
export function seatPods(
  field: Doc<"tournamentRegistrations">[],
  { seed, phaseOrder }: { seed: number; phaseOrder: number },
): DraftSeat[] {
  const random = createSeededRandom(pairingSeed(seed, phaseOrder, 7));
  const players = [...field];
  if (phaseOrder === 1) seededShuffle(players, random);
  let start = 0;
  return podSizes(players.length).flatMap((size, index) => {
    const pod = players.slice(start, start + size);
    start += size;
    if (phaseOrder > 1) seededShuffle(pod, random);
    return pod.map((registration, seat) => ({
      registrationId: registration._id,
      podNumber: index + 1,
      seatNumber: seat + 1,
    }));
  });
}

// Every seat of a phase's draft, pod by pod in seat order. Empty when the
// phase has not drafted.
export async function draftSeats(
  ctx: QueryCtx,
  phaseId: Id<"tournamentPhases">,
) {
  return await ctx.db
    .query("draftSeats")
    .withIndex("by_tournamentPhaseId_and_podNumber_and_seatNumber", (q) =>
      q.eq("tournamentPhaseId", phaseId),
    )
    .take(MAX_TOURNAMENT_PLAYERS);
}

export async function draftSeatFor(
  ctx: QueryCtx,
  phaseId: Id<"tournamentPhases">,
  registrationId: Id<"tournamentRegistrations">,
) {
  return await ctx.db
    .query("draftSeats")
    .withIndex("by_tournamentPhaseId_and_registrationId", (q) =>
      q.eq("tournamentPhaseId", phaseId).eq("registrationId", registrationId),
    )
    .unique();
}

export async function podSeats(
  ctx: QueryCtx,
  phaseId: Id<"tournamentPhases">,
  podNumber: number,
) {
  return await ctx.db
    .query("draftSeats")
    .withIndex("by_tournamentPhaseId_and_podNumber_and_seatNumber", (q) =>
      q.eq("tournamentPhaseId", phaseId).eq("podNumber", podNumber),
    )
    .take(16);
}

export async function writeDraftSeats(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
  phase: Doc<"tournamentPhases">,
  field: Doc<"tournamentRegistrations">[],
) {
  const seats = seatPods(field, {
    seed: tournament.seed,
    phaseOrder: phase.phaseOrder,
  });
  for (const seat of seats) {
    await ctx.db.insert("draftSeats", {
      tournamentId: tournament._id,
      tournamentPhaseId: phase._id,
      ...seat,
    });
  }
  return { podCount: seats.at(-1)?.podNumber ?? 0 };
}

export async function deleteDraftSeats(
  ctx: MutationCtx,
  phaseId: Id<"tournamentPhases">,
) {
  for (const seat of await draftSeats(ctx, phaseId)) {
    await ctx.db.delete("draftSeats", seat._id);
  }
}

// Players are at the draft tables or building their decks right now.
export function draftIsLive(
  phase: Pick<Doc<"tournamentPhases">, "draftStatus">,
) {
  return phase.draftStatus === "drafting" || phase.draftStatus === "building";
}

// Cancelling or completing an event ends its draft without touching the phase.
export async function liveDraftPhase(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
) {
  if (
    tournament.lifecycle !== "registration" &&
    tournament.lifecycle !== "in_progress"
  )
    return null;
  return (await phasesInOrder(ctx, tournament._id)).find(draftIsLive) ?? null;
}

// The draft whose decks a phase is played with: its own, or the last one
// before it when players keep their decks.
export function deckDraft(
  phases: Doc<"tournamentPhases">[],
  phase: Doc<"tournamentPhases">,
) {
  return (
    phases
      .filter(
        ({ phaseOrder, draftStatus }) =>
          phaseOrder <= phase.phaseOrder && draftStatus !== undefined,
      )
      .at(-1) ?? null
  );
}

// Lists are collected once, before play. After a later draft they describe
// decks nobody is playing any more.
export function listsOutdated(
  phases: Doc<"tournamentPhases">[],
  phase: Doc<"tournamentPhases">,
) {
  const draft = deckDraft(phases, phase);
  return draft !== null && draft.phaseOrder > 1;
}

// The draft whose pods still bound a phase's pairings. Keeping decks keeps the
// pods, until a cut breaks them up and leaves one field to pair together.
export function podDraft(
  phases: Doc<"tournamentPhases">[],
  phase: Doc<"tournamentPhases">,
) {
  const draft = deckDraft(phases, phase);
  if (!draft) return null;
  const cutSince = phases.some(
    ({ phaseOrder, phaseCutoff }) =>
      phaseOrder >= draft.phaseOrder &&
      phaseOrder < phase.phaseOrder &&
      phaseCutoff !== null,
  );
  return cutSince ? null : draft;
}

// The draft a player needs a seat in to return to active play, and why one
// without a seat can't, or null when none is needed. A drafted phase has no
// place for someone who was not in the draft: no pod to be paired in and no
// deck. Read once for a whole page of players.
export async function draftToReturnTo(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
): Promise<{ draftId: Id<"tournamentPhases">; refusal: string } | null> {
  if (tournament.format !== "draft") return null;
  const phases = await phasesInOrder(ctx, tournament._id);
  const phase = phases.find(draftIsLive) ?? selectCurrentPhase(phases);
  if (!phase) return null;
  // Between phases, what matters is the one about to start. A new draft will
  // seat whoever is in.
  const next =
    phase.phaseStatus === "completed"
      ? phases.find(({ phaseOrder }) => phaseOrder === phase.phaseOrder + 1)
      : phase;
  if (!next || (phaseDrafts(tournament, next) && !next.draftStatus))
    return null;
  const draft = deckDraft(phases, next);
  if (!draft) return null;
  return {
    draftId: draft._id,
    // Only a draft whose phase has no round yet can be undone.
    refusal:
      draft._id === next._id && next.phaseStatus === "upcoming"
        ? "This player has no draft seat. They can return if you undo the draft and seat it again."
        : "This player has no draft seat, so they cannot join this phase.",
  };
}

// Why a phase's next round cannot be paired yet, or null. Players without a
// seat can only turn up after a rewind: corrected results may let in someone
// who never drafted, and so may a later draft they were seated in. Only
// organizers see the reason, so it names players as their other views do.
export function draftRefusal(
  tournament: Doc<"tournaments">,
  phase: Doc<"tournamentPhases">,
  unseated: Doc<"tournamentRegistrations">[],
): string | null {
  const drafts = phaseDrafts(tournament, phase);
  if (drafts && phase.draftStatus === undefined) return "Seat the draft first";
  if (phase.draftStatus === "drafting") return "Start deck building first";
  if (unseated.length === 0) return null;
  const names = unseated
    .slice(0, 3)
    .map((entry) => organizerPlayerName(entry) ?? "Unnamed player");
  if (unseated.length > 3) names.push(`${unseated.length - 3} more`);
  const last = names.pop()!;
  const who = names.length > 0 ? `${names.join(", ")} and ${last}` : last;
  return `${who} ${unseated.length === 1 ? "has" : "have"} no draft seat. ${drafts && phase.phaseStatus === "upcoming" ? "Undo the draft and seat it again, or drop them." : "Drop them to continue."}`;
}
