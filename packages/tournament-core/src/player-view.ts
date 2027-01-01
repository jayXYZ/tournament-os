import { formatGameScoreline } from "./format";
import type { MyActiveMatch, MyCurrentMatch, MyDraft } from "./types";

// Presenter for the Player View (see CONTEXT.md): every app renders these
// descriptions verbatim, so state branching and copy exist once and cannot
// drift between clients. Apps own styling and mutation wiring only.

export type CurrentMatchAction = {
  kind: "report";
  matchId: MyActiveMatch["match"]["_id"];
  bestOf: MyActiveMatch["match"]["bestOf"];
  /** Whether equal game wins is a legal result in this phase. */
  allowDraws: MyActiveMatch["match"]["allowDraws"];
  opponentName: string;
};

export type BadgeTone = "default" | "secondary" | "outline" | "destructive";

export type PlayerBadge = { label: string; tone: BadgeTone };

// The viewer's draft table. Clients lay the seats out with the shared
// tableSeatPositions, with the viewer's own seat at the bottom.
export type DraftTable = {
  mySeat: number;
  seats: { seatNumber: number; label: string; left: boolean }[];
};

export type CurrentMatchDescription =
  | { kind: "loading" }
  // A draft seat, or the same seat while decks are built after it. The
  // subtitle names the neighbours, so it also reads the table out loud.
  | {
      kind: "draft";
      label: string;
      title: string;
      subtitle: string | null;
      body: string;
      table: DraftTable;
    }
  // A stateless wait or empty state: icon + title + body, no card chrome.
  | {
      kind: "status";
      icon: "hourglass" | "swords";
      title: string;
      body: string;
    }
  // A seat or match card: label eyebrow, title, optional companion line,
  // then whichever of body / scoreline+badge / note / action the state has.
  | {
      kind: "card";
      label: string;
      title: string;
      subtitle: string | null;
      body: string | null;
      scoreline: string | null;
      badge: PlayerBadge | null;
      note: string | null;
      action: CurrentMatchAction | null;
    };

export function describeCurrentMatch(
  currentMatch: MyCurrentMatch | undefined,
): CurrentMatchDescription {
  if (currentMatch === undefined) {
    return { kind: "loading" };
  }

  if (
    currentMatch.tournament.lifecycle === "completed" ||
    currentMatch.tournament.lifecycle === "cancelled"
  ) {
    const title =
      currentMatch.tournament.lifecycle === "completed"
        ? "Tournament complete"
        : "Tournament cancelled";
    if (
      currentMatch.kind === "match" &&
      currentMatch.match.matchStatus === "completed"
    ) {
      const card = describeActiveMatch(currentMatch);
      if (card.kind === "card")
        return { ...card, label: title + " · " + card.label };
    }
    return {
      kind: "status",
      icon: "swords",
      title,
      body: "Released results are available in standings and match history.",
    };
  }
  if (
    currentMatch.myRegistrationStatus === "disqualified" &&
    (currentMatch.kind === "not_started" ||
      currentMatch.kind === "between_rounds" ||
      currentMatch.kind === "pairings_pending")
  ) {
    return {
      kind: "status",
      icon: "swords",
      title: "Disqualified",
      body: "You are no longer eligible to play in this tournament. Your finished matches stay on record.",
    };
  }
  if (currentMatch.kind === "not_started") {
    if (currentMatch.myRegistrationStatus === "dropped") {
      return {
        kind: "status",
        icon: "swords",
        title: "Dropped",
        body: "You have dropped from this tournament. Ask the organizer if you want to return.",
      };
    }
    return {
      kind: "status",
      icon: "hourglass",
      title: "Waiting for round one",
      body:
        currentMatch.tournament.lifecycle === "in_progress"
          ? "The organizer is preparing pairings. They will appear here once published."
          : "Pairings will appear here as soon as the organizer starts the tournament.",
    };
  }

  if (currentMatch.kind === "draft") {
    return describeDraft(currentMatch.draft);
  }

  if (currentMatch.kind === "player_meeting") {
    // A seat is for a player still in the event: one who dropped or was
    // disqualified after the seating snapshot keeps the row but not the
    // seat.
    if (
      currentMatch.myRegistrationStatus === "dropped" ||
      currentMatch.myRegistrationStatus === "disqualified"
    ) {
      return {
        kind: "status",
        icon: "swords",
        title: "No seat for the player meeting",
        body:
          currentMatch.myRegistrationStatus === "dropped"
            ? "You have dropped from this tournament, so you are no longer seated."
            : "You have been disqualified from this tournament, so you are no longer seated.",
      };
    }
    return {
      kind: "card",
      label: "Player meeting",
      title:
        currentMatch.meeting.tableNumber === null
          ? "See the organizer for your seat"
          : `Table ${currentMatch.meeting.tableNumber}`,
      subtitle: currentMatch.meeting.seatmateName
        ? `with ${currentMatch.meeting.seatmateName}`
        : null,
      body: "Take your seat and check in with the organizer. Pairings will appear here once the meeting wraps up.",
      scoreline: null,
      badge: null,
      note: null,
      action: null,
    };
  }

  if (currentMatch.kind === "between_rounds") {
    return {
      kind: "status",
      icon: "hourglass",
      title: `Round ${currentMatch.round.roundNumber} complete`,
      body: currentMatch.round.isFinalRound
        ? "That was the final round. Check Standings for released results."
        : "Hang tight — the organizer is preparing the next round's pairings.",
    };
  }

  if (currentMatch.kind === "pairings_pending") {
    return {
      kind: "status",
      icon: "hourglass",
      title: `Round ${currentMatch.round.roundNumber} pairings pending`,
      body: "The organizer is reviewing this round's pairings. They will appear here once published.",
    };
  }

  if (currentMatch.kind === "no_match") {
    if (currentMatch.firstEligibleRound !== undefined) {
      return {
        kind: "status",
        icon: "hourglass",
        title: "Missed round",
        body: `You joined after this round was paired. You’re eligible to play from round ${currentMatch.firstEligibleRound}.`,
      };
    }
    return {
      kind: "status",
      icon: "swords",
      title: "No match this round",
      body:
        currentMatch.myRegistrationStatus === "dropped"
          ? "You have dropped from this tournament, so you are no longer paired."
          : currentMatch.myRegistrationStatus === "disqualified"
            ? "You have been disqualified from this tournament, so you are no longer paired."
            : currentMatch.myRegistrationStatus === "eliminated"
              ? "You have been eliminated, so you are no longer paired."
              : "You are not paired this round.",
    };
  }

  return describeActiveMatch(currentMatch);
}

// Whether the viewer can report their current match, with everything the
// report dialog needs. The availability rule lives here so the card's report
// button and the drop dialog's concession warning read the same answer.
export function reportAction(
  currentMatch: MyCurrentMatch | undefined,
): CurrentMatchAction | null {
  if (
    currentMatch === undefined ||
    currentMatch.kind !== "match" ||
    currentMatch.tournament.lifecycle !== "in_progress" ||
    currentMatch.tournament.suspended
  ) {
    return null;
  }
  const { match, me, opponent } = currentMatch;
  if (me.isBye || match.matchStatus !== "upcoming") {
    return null;
  }
  return {
    kind: "report",
    matchId: match._id,
    bestOf: match.bestOf,
    allowDraws: match.allowDraws,
    opponentName: opponent?.name ?? "Opponent",
  };
}

// The live read of a result as it is entered — the scoreline the report
// will record, phrased from the reporter's seat — shown above the submit
// control on every reporting surface so the two clients never word it
// differently.
export function describeResultPreview(
  myGameWins: number,
  opponentGameWins: number,
  gameDraws: number,
  opponentName: string,
): string {
  const outcome =
    myGameWins > opponentGameWins
      ? "You win"
      : myGameWins < opponentGameWins
        ? `${opponentName} wins`
        : "Draw";
  return `${myGameWins}–${opponentGameWins}–${gameDraws} · ${outcome}`;
}

// The drop confirmation dialog's description. The concession half reads the
// server's dropWouldConcede fact rather than deriving from the visible
// match: the engine concedes an unfinished current-round match even while
// its pairings are still unpublished — a state with no match card to derive
// from — so only the server can answer.
export function describeDropConfirmation(
  currentMatch: MyCurrentMatch | undefined,
): string {
  const wouldConcede =
    currentMatch !== undefined &&
    (currentMatch.kind === "match" ||
      currentMatch.kind === "pairings_pending") &&
    currentMatch.dropWouldConcede;
  if (!wouldConcede) {
    return "You will not be paired in any future rounds. Dropping cannot be undone from here; the organizer can reinstate you.";
  }
  // Before pairings are published the match cannot have been played, so the
  // "report the real result first" nudge would ask the impossible.
  if (currentMatch.kind === "pairings_pending") {
    return "This round already includes a match for you — dropping now concedes it, and your opponent takes the win. Dropping cannot be undone from here; the organizer can reinstate you.";
  }
  const played = currentMatch.tournament.suspended
    ? "Results cannot be reported while the event is suspended."
    : "If you actually finished the match, report the real result first.";
  return `Your current match has no result yet — dropping now concedes it, and your opponent takes the win. ${played} Dropping cannot be undone from here; the organizer can reinstate you.`;
}

// The compact status badge for a header or app bar. A drop outranks
// everything; a completed tournament outranks round state.
export function describeHeaderBadge(
  currentMatch: MyCurrentMatch | undefined,
): PlayerBadge | null {
  if (currentMatch === undefined) {
    return null;
  }
  if (currentMatch.myRegistrationStatus === "dropped") {
    return { label: "Dropped", tone: "destructive" };
  }
  if (currentMatch.myRegistrationStatus === "disqualified") {
    return { label: "Disqualified", tone: "destructive" };
  }
  if (currentMatch.tournament.lifecycle === "completed") {
    return { label: "Completed", tone: "secondary" };
  }
  if (currentMatch.kind === "not_started") {
    // Round one was rewound, but its draft still stands.
    return currentMatch.tournament.lifecycle === "in_progress"
      ? { label: "Waiting for round one", tone: "secondary" }
      : { label: "Not started", tone: "outline" };
  }
  if (currentMatch.kind === "draft") {
    return {
      label:
        currentMatch.draft.stage === "building" ? "Deck building" : "Drafting",
      tone: "default",
    };
  }
  if (
    currentMatch.kind === "match" ||
    currentMatch.kind === "between_rounds" ||
    currentMatch.kind === "pairings_pending"
  ) {
    return {
      label: `Round ${currentMatch.round.roundNumber}`,
      tone: "default",
    };
  }
  return null;
}

function describeDraft(draft: MyDraft["draft"]): CurrentMatchDescription {
  const building = draft.stage === "building";
  const seats = draft.seats.map(({ seatNumber, name, left }) => ({
    seatNumber,
    label: name ?? "Unnamed player",
    left,
  }));
  return {
    kind: "draft",
    label: building ? "Deck building" : "Draft",
    title: `Pod ${draft.podNumber} · Seat ${draft.seatNumber}`,
    subtitle: describeNeighbours(seats, draft.seatNumber),
    body: building
      ? "Build your deck before time runs out. Your first pairing will appear here."
      : "Pass the first pack to your left. The direction reverses with each new pack.",
    table: { mySeat: draft.seatNumber, seats },
  };
}

// Seats run clockwise, so the next seat still taken is on the viewer's left.
function describeNeighbours(seats: DraftTable["seats"], mySeat: number) {
  const mine = seats.findIndex((seat) => seat.seatNumber === mySeat);
  const others = [...seats.slice(mine + 1), ...seats.slice(0, mine)].filter(
    (seat) => !seat.left,
  );
  const left = others.at(0);
  const right = others.at(-1);
  if (!left || !right) return null;
  return left === right
    ? `${left.label} is across from you`
    : `${left.label} is on your left, ${right.label} on your right`;
}

function describeActiveMatch(
  currentMatch: MyActiveMatch,
): CurrentMatchDescription {
  const { match, me, opponent, round } = currentMatch;
  const label = round.isFinalRound
    ? `${round.roundName} · Final round`
    : round.roundName;

  // A bye is completed at pairing time, so it must precede the result
  // branches: the player sees the award, never a scoreline.
  if (me.isBye) {
    return {
      kind: "card",
      label,
      title: "You have a bye",
      subtitle: null,
      body: "You receive an automatic match win this round. Sit back and enjoy the break.",
      scoreline: null,
      badge: null,
      note: null,
      action: null,
    };
  }

  const title = `Table ${match.tableNumber ?? "—"}`;
  const subtitle = `vs ${opponent?.name ?? "your opponent"}`;

  if (match.matchStatus === "upcoming") {
    return {
      kind: "card",
      label,
      title,
      subtitle,
      body: currentMatch.tournament.suspended
        ? null
        : "Play your match, then report the result here. Either player can report.",
      scoreline: null,
      badge: null,
      note: null,
      action: reportAction(currentMatch),
    };
  }

  return {
    kind: "card",
    label,
    title,
    subtitle,
    body: null,
    scoreline: scorelineForResult(me),
    ...resultProvenance(currentMatch),
    action: null,
  };
}

// A drop's concession (see CONTEXT.md "Concession") completes the match with
// no reporting player, so it must be distinguished before the reporter
// branches; a completed match with no reporter was entered by the organizer.
function resultProvenance(currentMatch: MyActiveMatch): {
  badge: PlayerBadge;
  note: string | null;
} {
  const { match, me } = currentMatch;
  if (match.currentResultKind === "concession") {
    return {
      badge: {
        label: me.outcome === "loss" ? "You conceded" : "Opponent conceded",
        tone: "secondary",
      },
      note: "A drop during an unfinished match concedes it. Played to a result first? Find a judge or the tournament organizer.",
    };
  }
  // A disqualification's match loss (CONTEXT.md "Disqualification (DQ)").
  // The opponent learns only that the match was awarded; the reason is the
  // organizer's.
  if (match.currentResultKind === "dq") {
    return {
      badge: {
        label:
          me.outcome === "loss"
            ? "You were disqualified"
            : "Opponent disqualified",
        tone: "secondary",
      },
      note:
        me.outcome === "loss"
          ? "Questions? Find the head judge or the tournament organizer."
          : null,
    };
  }
  // The adjudications (see CONTEXT.md "Forfeit" and "No-Show") are awarded
  // by the organizer without play. A loss with no games against it is the
  // double no-show: both players lost, so neither line names an opponent's
  // win.
  if (match.currentResultKind === "forfeit") {
    return {
      badge: {
        label: me.outcome === "loss" ? "You forfeited" : "Opponent forfeited",
        tone: "secondary",
      },
      note: AWARDED_RESULT_NOTE,
    };
  }
  if (match.currentResultKind === "no_show") {
    return {
      badge: {
        label:
          me.outcome !== "loss"
            ? "Opponent absent"
            : isDoubleLossLine(me)
              ? "Both players absent"
              : "Marked absent",
        tone: "secondary",
      },
      note: AWARDED_RESULT_NOTE,
    };
  }
  if (match.reportedByRegistrationId) {
    return {
      badge: {
        label:
          match.reportedByRegistrationId === me.registrationId
            ? "Reported by you"
            : "Reported by opponent",
        tone: "outline",
      },
      note: "Result wrong? Find a judge or the tournament organizer.",
    };
  }
  return {
    badge: { label: "Recorded by organizer", tone: "secondary" },
    note: null,
  };
}

const AWARDED_RESULT_NOTE =
  "Awarded by the organizer without play. Not right? Find a judge or the tournament organizer.";

// A stored loss with no games against it: the player's side of a double
// match loss, where the opponent lost too.
function isDoubleLossLine(me: MyActiveMatch["me"]) {
  return (
    me.outcome === "loss" &&
    (me.gameWins ?? 0) === 0 &&
    (me.gameLosses ?? 0) === 0
  );
}

function scorelineForResult(me: MyActiveMatch["me"]): string {
  const wins = me.gameWins ?? 0;
  const losses = me.gameLosses ?? 0;
  if (isDoubleLossLine(me)) return "Double loss";
  const scoreline = formatGameScoreline(wins, losses, me.gameDraws ?? 0);
  // The stored result line is authoritative — awarded results and double
  // losses are not derivable from game counts. The comparison is only a
  // fallback for a completed match missing its revision.
  const outcome =
    me.outcome ?? (wins > losses ? "win" : wins < losses ? "loss" : "draw");
  if (outcome === "win") {
    return `You win ${scoreline}`;
  }
  if (outcome === "loss") {
    return `You lose ${scoreline}`;
  }
  return `Draw ${scoreline}`;
}

// The viewer's Match Time Extension for useRoundTimer: present only while
// the Player View shows a match staff extended. Every other state (no match,
// between rounds, a meeting) runs on the round's own timer.
export function myMatchTimeExtension(current: MyCurrentMatch | undefined) {
  return current?.kind === "match" ? current.match.timeExtension : null;
}
