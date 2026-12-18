import type { PlayerTournamentEvent } from "./player-access";

export function scheduleWarningText(
  convention: Pick<
    NonNullable<PlayerTournamentEvent["convention"]>,
    "scheduleWarning"
  > | null,
) {
  switch (convention?.scheduleWarning) {
    case "same_start":
      return "Schedule conflict. Another event you entered or applied for at this convention starts at the same time. Check your schedule before committing to both.";
    case "both_live":
      return "Schedule conflict. You’re active in two events underway at this convention. Check with the organizers.";
    case "incomplete":
      return "We couldn’t check all your entries for conflicts. Review your schedule with the organizers.";
    default:
      return null;
  }
}

export function decklistSharingLabel(
  policy: NonNullable<PlayerTournamentEvent["publication"]["decklists"]>,
  lifecycle: PlayerTournamentEvent["tournament"]["lifecycle"],
) {
  if (lifecycle === "cancelled" && !policy.canView) {
    return "This cancelled tournament has no shared decklists available to you.";
  }
  const notice =
    lifecycle === "setup" || lifecycle === "registration"
      ? " Organizers can change sharing before play starts."
      : "";
  if (policy.timing === "private")
    return "Decklists stay private to each player and event staff." + notice;
  const audience =
    policy.audience === "registered"
      ? "registered players"
      : "event page visitors";
  const timing = policy.timing === "start" ? "start" : "completion";
  return `Decklists are shared with ${audience} at tournament ${timing}.${notice}`;
}

export function formatPercent(value: number) {
  return `${(value * 100).toFixed(1)}%`;
}

export function formatRecord(wins: number, losses: number, draws: number) {
  return `${wins}–${losses}–${draws}`;
}

// A match's game scoreline. Drawn games are the uncommon case, so they are
// appended only when present: "2–1", but "1–1–1" for a match with a draw.
export function formatGameScoreline(
  gameWins: number,
  gameLosses: number,
  gameDraws: number,
  outcome?: "win" | "loss" | "draw" | "pending" | null,
) {
  if (
    outcome === "loss" &&
    gameWins === 0 &&
    gameLosses === 0 &&
    gameDraws === 0
  )
    return "Double loss";
  return gameDraws > 0
    ? `${gameWins}–${gameLosses}–${gameDraws}`
    : `${gameWins}–${gameLosses}`;
}

export function displayPlayerName(name: string | null | undefined) {
  return name ?? "Unknown player";
}

// Marker for a result that was awarded rather than played (see CONTEXT.md
// "Awarded Result"). Awarded results are recorded with the scoreline the
// structure dictates, so a scoreline alone cannot distinguish a Concession
// from a played win — views must carry this label beside it. "played" (and a
// match with no result yet) returns null: the default case gets no marker.
// "bye" returns null too — a bye's pairing has no opponent, and every
// surface already names that in the pairing itself, so a marker beside the
// scoreline would just say it twice.
export function matchResultKindLabel(
  kind:
    | "played"
    | "bye"
    | "concession"
    | "forfeit"
    | "no_show"
    | "dq"
    | null
    | undefined,
) {
  switch (kind) {
    case "concession":
      return "Conceded";
    case "forfeit":
      return "Forfeit";
    case "no_show":
      return "No show";
    case "dq":
      return "DQ";
    default:
      return null;
  }
}

type StandingStatusInput = {
  registrationStatus:
    | "active"
    | "eliminated"
    | "dropped"
    | "disqualified"
    | null
    | undefined;
  playoffStatus?:
    | "not_started"
    | "active"
    | "champion"
    | "eliminated"
    | "cut"
    | null;
  eliminatedInRoundNumber?: number | null;
};

// Status marker shown next to a player's name in standings. Shared by the
// organizer and player views so the two stay symmetrical.
export function standingStatusLabel(row: StandingStatusInput) {
  // Standings keep every participant ranked, so non-active players need a
  // marker; a drop or DQ outranks any playoff state.
  if (row.registrationStatus === "dropped") {
    return "Dropped";
  }
  if (row.registrationStatus === "disqualified") {
    return "DQ";
  }
  if (row.playoffStatus === "champion") {
    return "Champion";
  }
  if (row.playoffStatus === "active") {
    return "Still active";
  }
  if (row.playoffStatus === "eliminated") {
    return row.eliminatedInRoundNumber == null
      ? "Eliminated"
      : `Eliminated R${row.eliminatedInRoundNumber}`;
  }
  if (row.playoffStatus === "cut") {
    return "Missed cut";
  }
  // Swiss rows have no playoff state; a cut at a phase boundary shows
  // through the live registration instead.
  if (row.registrationStatus === "eliminated") {
    return "Eliminated";
  }
  return null;
}
