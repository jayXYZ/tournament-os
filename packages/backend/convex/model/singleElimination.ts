import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { Pairing } from "./pairing";
import { activeRegistrations } from "./registrations";
import { bracketMatchWinner } from "./standings";
import { roundMatchesWithPlayers } from "./tournaments";

// A bracket seat's holder entering the next round: the registration that won
// the seat's match, or null for a seat with nobody left to play it, because a
// double match loss emptied it or its winner has left the tournament.
export type BracketSeatWinner = Doc<"tournamentRegistrations"> | null;

// The completed round's seat winners in bracket-seat order: the registrations
// whose seats the next bracket round is built from. The stored bracketSeat is
// what carries the order — the round's matches read back in table order
// instead would hoist every bye (no table) out of its bracket position and
// corrupt the bracket's halves. A departed winner's seat stays in the order
// deliberately — bracket structure is sacred, so a drop never revives the
// defeated opponent; the empty seat advances and the walkover materializes
// when the next round is paired (see ADR 0001 and CONTEXT.md "Walkover"). The
// result is positional: index i is seat i + 1, and a seat with no live holder
// is null, as is one the round never had a match for because both seats
// feeding it were already empty. Leaving such a seat out instead would
// shift every later seat into the wrong half. Seats past the last match are
// simply absent; an absent seat pairs like an empty one.
export async function singleEliminationSeatWinners(
  ctx: QueryCtx,
  round: Pick<Doc<"tournamentRounds">, "_id" | "tournamentId">,
): Promise<BracketSeatWinner[]> {
  const matchesWithPlayers = await roundMatchesWithPlayers(ctx, round._id);
  const winnerIdBySeat = new Map<number, Id<"tournamentRegistrations">>();
  let lastSeat = 0;
  for (const matchWithPlayers of matchesWithPlayers) {
    const seat = requireBracketSeat(matchWithPlayers.match);
    lastSeat = Math.max(lastSeat, seat);
    const winner = bracketMatchWinner(matchWithPlayers);
    if (winner !== null) {
      winnerIdBySeat.set(seat, winner.playerId);
    }
  }
  // Completing a bracket round eliminates everyone else, so the active field
  // is the winners still in the event. One range reads it, however many seats.
  const active = new Map(
    (await activeRegistrations(ctx, round.tournamentId)).map((player) => [
      player._id,
      player,
    ]),
  );
  return Array.from({ length: lastSeat }, (_, index) => {
    const winnerId = winnerIdBySeat.get(index + 1);
    return (winnerId && active.get(winnerId)) ?? null;
  });
}

// Whether a completed bracket round's seat winners leave no one to pair:
// every remaining seat-holder has left the tournament (or the seat was
// emptied by a double match loss), so chained walkovers have no one to award
// and completing the tournament is the only move left. Shared by the
// next-round verdict and the board's next-step projection.
export function allSeatWinnersDeparted(
  seatWinners: BracketSeatWinner[],
): boolean {
  return !seatWinners.some(
    (registration) => registration?.participationStatus === "active",
  );
}

function requireBracketSeat(match: Doc<"tournamentMatches">): number {
  if (match.bracketSeat === undefined) {
    throw new Error("Single-elimination match is missing its bracket seat");
  }
  return match.bracketSeat;
}

// Pairs a bracket round from the previous round's seat winners, materializing
// walkovers (CONTEXT.md "Walkover"): adjacent seats meet; a seat whose holder
// has left the tournament concedes the match uncontested, so the scheduled
// opponent receives it as a Bye. A pair with no live player advances no seat
// at all — the walkover chains, and the seat's scheduled opponent next round
// is walked over in turn. A defeated player is never revived into a slot. An
// odd trailing seat is one whose scheduled opponent's seat already emptied.
// A seat a double match loss emptied has no holder at all and is walked over
// exactly like a departed one. Every pairing carries the position of its
// seat pair, so a pair that creates no match leaves a gap rather than
// pulling the pairs after it up a position.
export function planSingleEliminationPairings(
  seatWinners: BracketSeatWinner[],
): Pairing[] {
  const live = (seat: BracketSeatWinner | undefined) =>
    seat?.participationStatus === "active" ? seat : null;
  const pairings: Pairing[] = [];
  for (let index = 0; index < seatWinners.length; index += 2) {
    const one = live(seatWinners[index]);
    const two = live(seatWinners.at(index + 1));
    const bracketSeat = index / 2 + 1;
    if (one && two) {
      pairings.push({
        playerOne: one,
        playerTwo: two,
        isBye: false,
        bracketSeat,
      });
    } else if (one) {
      pairings.push({ playerOne: one, isBye: true, bracketSeat });
    } else if (two) {
      pairings.push({ playerOne: two, isBye: true, bracketSeat });
    }
  }
  return pairings;
}

// Named from the round's structural position — how many bracket rounds remain,
// counting the round being named — so a bracket thinned by chained walkovers
// keeps its structural name: a lone remaining seat still plays (and can win)
// the Finals by walkover.
export function singleEliminationRoundName(roundsRemaining: number) {
  if (roundsRemaining <= 1) {
    return "Finals";
  }
  if (roundsRemaining === 2) {
    return "Semifinals";
  }
  if (roundsRemaining === 3) {
    return "Quarterfinals";
  }
  return `Round of ${2 ** roundsRemaining}`;
}
