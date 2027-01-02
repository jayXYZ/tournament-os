import { v, type Infer } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { currentUserOrNull } from "./access";
import { phaseByOrder } from "./phases";
import { registrationForUser } from "./registrations";
import {
  isPubliclyViewable,
  tournamentByPublicCode,
  tournamentViewAccess,
} from "./tournaments";
import { decklistPublication, publicationAudience } from "../validators";

type Tournament = Doc<"tournaments">;

export const publicationView = v.object({
  pairings: v.boolean(),
  standings: v.boolean(),
  // Whether anyone may read the standings, signed in or not. Every client
  // then subscribes to getPublicStandings with the public code alone.
  standingsOpen: v.boolean(),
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

type ViewAccess = Pick<
  Awaited<ReturnType<typeof tournamentViewAccess>>,
  "viewer" | "confirmed" | "invited"
>;

// The viewer and whether they hold a confirmed seat, reusing whatever the
// access check already read.
async function confirmedViewer(
  ctx: QueryCtx,
  tournament: Tournament,
  access: ViewAccess,
) {
  const viewer = access.viewer ?? (await currentUserOrNull(ctx));
  const confirmed =
    viewer !== null &&
    (access.confirmed ??
      (await registrationForUser(ctx, tournament._id, viewer._id))
        ?.entryStatus === "confirmed");
  return { viewer, confirmed };
}

// Standings check their own audience alone. Reading the viewer for a
// restricted pairings or decklist audience would give every signed-in viewer
// a separate cached copy of the whole table.
export async function standingsEvent(
  ctx: QueryCtx,
  { publicCode, inviteCode }: { publicCode: string; inviteCode?: string },
) {
  const tournament = await tournamentByPublicCode(ctx, publicCode);
  if (!tournament) return null;
  const access = await tournamentViewAccess(ctx, tournament, inviteCode);
  if (!access.allowed) return null;
  if (resultsAudience(tournament, false).standings) return tournament;
  const { confirmed } = await confirmedViewer(ctx, tournament, access);
  return resultsAudience(tournament, confirmed).standings ? tournament : null;
}

export async function listsReleased(
  ctx: QueryCtx,
  tournament: Tournament,
  phases?: Doc<"tournamentPhases">[],
) {
  if (
    !tournament.decklistRequired ||
    tournament.decklistPublication === "private"
  )
    return false;
  if (tournament.lifecycle === "completed") return true;
  if (
    tournament.decklistPublication !== "start" ||
    (tournament.lifecycle !== "in_progress" &&
      tournament.lifecycle !== "cancelled")
  )
    return false;
  // Lists go out with round one, not with a first draft: players are still
  // building then. Cancellation keeps the first phase's round pointer. A
  // meeting or draft never sets it and rewinding round one clears it.
  const first = phases
    ? phases.find((phase) => phase.phaseOrder === 1)
    : await phaseByOrder(ctx, tournament._id, 1);
  return first?.phaseCurrentRound !== undefined;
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
  access: ViewAccess,
) {
  if (tournament.format === "registration only")
    return {
      tournament,
      viewer: access.viewer,
      invited: access.invited === true,
      publication: {
        ...resultsAudience(tournament, false),
        standingsOpen: false,
        decklists: undefined,
      },
    };
  const released = await listsReleased(ctx, tournament);
  const unrestricted = resultsAudience(tournament, false);
  const needsSeat =
    !unrestricted.pairings ||
    !unrestricted.standings ||
    (released && tournament.decklistAudience === "registered");
  const { viewer, confirmed } = needsSeat
    ? await confirmedViewer(ctx, tournament, access)
    : { viewer: access.viewer, confirmed: false };
  const publication: Infer<typeof publicationView> = {
    ...resultsAudience(tournament, confirmed),
    standingsOpen: isPubliclyViewable(tournament) && unrestricted.standings,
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
