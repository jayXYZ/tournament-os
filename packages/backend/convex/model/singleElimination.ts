import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { DATABASE_IO_BATCH_SIZE, mapAsyncInBatches } from "./batching";
import type { Pairing } from "./pairing";
import { eliminatePlayers } from "./participation";
import { type RoundMatchWithPlayers, bracketMatchWinner } from "./standings";
import { roundMatchesWithPlayers } from "./tournaments";

// A bracket seat's holder entering the next round: the registration that won
// the seat's match, or null for a seat a double match loss emptied.
export type BracketSeatWinner = Doc<"tournamentRegistrations"> | null;

// The completed round's seat winners in bracket-seat order: the registrations
// whose seats the next bracket round is built from. The stored bracketSeat is
// what carries the order — the round's matches read back in table order
// instead would hoist every bye (no table) out of its bracket position and
// corrupt the bracket's halves. Departed winners are included deliberately —
// bracket structure is sacred, so a drop never revives the defeated opponent;
// the seat advances and the walkover materializes when the next round is
// paired (see ADR 0001 and CONTEXT.md "Walkover"). The result is positional:
// index i is seat i + 1, and a seat with no holder is null — one a double
// match loss emptied, or one the round never had a match for because both
// seats feeding it were already empty. Leaving such a seat out instead would
// shift every later seat into the wrong half. Seats past the last match are
// simply absent; an absent seat pairs like an empty one.
export async function singleEliminationSeatWinners(
  ctx: QueryCtx,
  roundId: Id<"tournamentRounds">,
): Promise<BracketSeatWinner[]> {
  const matchesWithPlayers = await roundMatchesWithPlayers(ctx, roundId);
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
  return await mapAsyncInBatches(
    Array.from(
      { length: lastSeat },
      (_, index) => winnerIdBySeat.get(index + 1) ?? null,
    ),
    DATABASE_IO_BATCH_SIZE,
    async (playerId) => {
      if (playerId === null) {
        return null;
      }
      const registration = await ctx.db.get(playerId);
      if (!registration) {
        throw new Error("Seat winner's registration not found");
      }
      return registration;
    },
  );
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

export async function eliminateSingleEliminationLosers(
  ctx: MutationCtx,
  round: Doc<"tournamentRounds">,
  matchesWithPlayers: RoundMatchWithPlayers[],
  participants: Iterable<{ registration: Doc<"tournamentRegistrations"> }>,
) {
  // Only a winner (including a bye) holds a seat in the next round.
  // Checking the roster also covers a reinstatement after a walkover or
  // after a no-cut bracket was seeded without the dropped player. Neither
  // has a match to lose. A double loss leaves both players without a seat.
  const winners = new Set<Id<"tournamentRegistrations">>();
  for (const pairing of matchesWithPlayers) {
    const winner = bracketMatchWinner(pairing);
    if (winner) winners.add(winner.playerId);
  }
  const eliminated: Doc<"tournamentRegistrations">[] = [];
  const droppedDepartures: Doc<"tournamentRegistrations">[] = [];
  for (const { registration } of participants) {
    if (winners.has(registration._id)) continue;
    if (registration.participationStatus === "active") {
      eliminated.push(registration);
    } else if (
      registration.participationStatus === "dropped" &&
      !registration.eliminatedByRoundId
    ) {
      // Keep the drop and stamp the exit for any later reinstatement.
      droppedDepartures.push(registration);
    }
  }
  // completeRound calls this right after rewriting the round's standings, so
  // round._id is the tournament's latest completed round — the contract
  // eliminatePlayers needs to land the status repair on that round's rows.
  await eliminatePlayers(ctx, {
    active: eliminated,
    dropped: droppedDepartures,
    byRoundId: round._id,
  });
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
