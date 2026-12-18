import { v, type Infer } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { currentUserOrNull } from "./access";
import { phaseByOrder } from "./phases";
import { registrationForUser } from "./registrations";
import { tournamentByPublicCode, tournamentViewAccess } from "./tournaments";
import { decklistPublication, publicationAudience } from "../validators";

type Tournament = Doc<"tournaments">;

export const publicationView = v.object({
  pairings: v.boolean(),
  standings: v.boolean(),
  decklists: v.optional(
    v.object({
      audience: publicationAudience,
      timing: decklistPublication,
      canView: v.boolean(),
    }),
  ),
});

// Apply only after the event or profile's own discovery gate. Staff privileges
// belong to management queries. A dropped or eliminated entrant still holds
// a confirmed registration.
export function resultsAudience(tournament: Tournament, confirmed: boolean) {
  if (tournament.format === "registration only")
    return { pairings: false, standings: false };
  return {
    pairings: confirmed || tournament.pairingsAudience !== "registered",
    standings: confirmed || tournament.standingsAudience !== "registered",
  };
}

export async function listsReleased(ctx: QueryCtx, tournament: Tournament) {
  if (
    !tournament.decklistRequired ||
    tournament.decklistPublication === "private"
  )
    return false;
  if (tournament.lifecycle === "completed") return true;
  if (tournament.decklistPublication !== "start") return false;
  if (tournament.lifecycle === "cancelled") {
    // Cancellation keeps the first phase's round pointer. A meeting never
    // sets it and rewinding round one clears it.
    return (
      (await phaseByOrder(ctx, tournament._id, 1))?.phaseCurrentRound !==
      undefined
    );
  }
  return tournament.lifecycle === "in_progress";
}

// Shared by the page and direct reads. F14 must check decklists?.canView
// here before looking up any list, then apply its per-list eligibility rules.
export async function eventPublication(
  ctx: QueryCtx,
  { publicCode, inviteCode }: { publicCode: string; inviteCode?: string },
) {
  const tournament = await tournamentByPublicCode(ctx, publicCode);
  if (!tournament) return null;
  const access = await tournamentViewAccess(ctx, tournament, inviteCode);
  if (!access.allowed) return null;

  return publicationForViewer(ctx, tournament, access);
}

export async function publicationForViewer(
  ctx: QueryCtx,
  tournament: Tournament,
  access: Pick<
    Awaited<ReturnType<typeof tournamentViewAccess>>,
    "viewer" | "confirmed" | "invited"
  >,
) {
  if (tournament.format === "registration only")
    return {
      tournament,
      viewer: access.viewer,
      invited: access.invited === true,
      publication: {
        ...resultsAudience(tournament, false),
        decklists: undefined,
      },
    };
  const released = await listsReleased(ctx, tournament);
  const unrestricted = resultsAudience(tournament, false);
  const needsSeat =
    !unrestricted.pairings ||
    !unrestricted.standings ||
    (released && tournament.decklistAudience === "registered");
  const viewer =
    access.viewer ?? (needsSeat ? await currentUserOrNull(ctx) : null);
  const confirmed =
    needsSeat &&
    viewer !== null &&
    (access.confirmed ??
      (await registrationForUser(ctx, tournament._id, viewer._id))
        ?.entryStatus === "confirmed");
  const publication: Infer<typeof publicationView> = {
    ...resultsAudience(tournament, confirmed),
    decklists: tournament.decklistRequired
      ? {
          audience: tournament.decklistAudience ?? "event",
          timing: tournament.decklistPublication ?? "completion",
          canView:
            released &&
            (confirmed || tournament.decklistAudience !== "registered"),
        }
      : undefined,
  };
  return { tournament, viewer, publication, invited: access.invited === true };
}
