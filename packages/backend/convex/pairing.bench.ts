import { expect, test } from "vitest";

import type { Doc, Id } from "./_generated/dataModel";
import {
  buildPodPairings,
  buildSwissPairings,
  type RankedRegistration,
} from "./model/pairing";
import {
  comparableFromStats,
  compareStandingRows,
  type OpponentFeeds,
  type PlayerStats,
} from "./model/standings";
import { createSeededRandom } from "./model/random";

// Synthetic prior-opponent graphs at the 128-round limit. Time the public
// pairing function, including ordering and repairs, without fixture setup.
function benchmark(
  name: string,
  size: number,
  met: (i: number, j: number) => boolean,
  minimum: number,
) {
  const ids = Array.from(
    { length: size },
    (_, i) => String(i) as Id<"tournamentRegistrations">,
  );
  const field: RankedRegistration[] = ids.map((_id, i) => ({
    registration: { _id } as Doc<"tournamentRegistrations">,
    standingRank: i + 1,
    matchPoints: 0,
    opponentMatchWinPct: 0,
    gameWinPct: 0,
    opponentGameWinPct: 0,
    tiebreakRandom: 0,
    tiebreakId: _id,
    opponentIds: new Set(ids.filter((_, j) => i !== j && met(i, j))),
    byeCount: 0,
  }));
  const run = () =>
    buildSwissPairings(field, {
      seed: 1,
      roundNumber: 128,
      finalRound: true,
      powerPairFinalRound: true,
    });
  const pairs = run();
  expect(
    pairs.flatMap((p) => [p.playerOne._id, p.playerTwo!._id]).sort(),
  ).toEqual([...ids].sort());
  expect(
    pairs.filter((p) => met(Number(p.playerOne._id), Number(p.playerTwo!._id))),
  ).toHaveLength(minimum);
  test(name, async ({ bench }) => {
    await bench(name, () => {
      run();
    }).run();
  });
}

// The last 128 can all float up. Two odd components need a single
// cross-component repeat. A complete history leaves no fresh edges.
benchmark("2048, saturated tail", 2048, (i, j) => i >= 1920 && j >= 1920, 0);
benchmark(
  "254, two odd fresh components",
  254,
  (i, j) => i < 127 !== j < 127,
  1,
);
benchmark("128, all opponents exhausted", 128, () => true, 64);
// Nothing fresh crosses the halves, and both are odd. Proving that one repeat
// is unavoidable searches the whole graph, the slowest arrangement tried. No
// event can reach it: every player has met over a thousand others, and an event
// has at most 128 rounds. It bounds the search rather than describing one.
benchmark(
  "2048, two odd fresh components, unreachable",
  2048,
  (i, j) => i < 1023 !== j < 1023,
  1,
);

type PlayerId = Id<"tournamentRegistrations">;

// Play a full field through `rounds` rounds with the real pairings and
// standings order. The seeded results include draws and 2-1 wins, so the
// tiebreaker fractions have the mixed denominators of a real late round.
function playSwiss(size: number, rounds: number) {
  const random = createSeededRandom(size + rounds);
  const stats = new Map<PlayerId, PlayerStats>();
  for (let i = 0; i < size; i++) {
    const _id = `registration${String(i).padStart(20, "0")}` as PlayerId;
    stats.set(_id, {
      registration: { _id } as Doc<"tournamentRegistrations">,
      matchPoints: 0,
      matchWins: 0,
      matchLosses: 0,
      matchDraws: 0,
      gameWins: 0,
      gameLosses: 0,
      gameDraws: 0,
      opponentIds: [],
      byeCount: 0,
      byeGameWins: 0,
      missedRoundCount: 0,
      tiebreakRandom: random(),
    });
  }
  const standings = () => {
    const feeds: OpponentFeeds = new Map();
    return [...stats.values()]
      .map((player) => comparableFromStats(player, stats, feeds))
      .sort(compareStandingRows);
  };
  const field = (): RankedRegistration[] =>
    standings().map((row, i) => {
      const player = stats.get(row.tiebreakId as PlayerId)!;
      return {
        ...row,
        registration: player.registration,
        standingRank: i + 1,
        opponentIds: new Set(player.opponentIds),
        byeCount: 0,
      };
    });
  const pair = (ranked: RankedRegistration[], roundNumber: number) =>
    buildSwissPairings(ranked, {
      seed: 1,
      roundNumber,
      finalRound: false,
      powerPairFinalRound: false,
    });
  for (let round = 1; round <= rounds; round++) {
    for (const { playerOne, playerTwo } of pair(field(), round)) {
      const one = stats.get(playerOne._id)!;
      const two = stats.get(playerTwo!._id)!;
      // A repeat here would mean the field is too small for this many rounds.
      expect(one.opponentIds).not.toContain(playerTwo!._id);
      one.opponentIds.push(playerTwo!._id);
      two.opponentIds.push(playerOne._id);
      const roll = random();
      if (roll < 0.06) {
        for (const player of [one, two]) {
          player.matchDraws++;
          player.matchPoints++;
          player.gameWins++;
          player.gameLosses++;
          player.gameDraws++;
        }
        continue;
      }
      const [winner, loser] = roll < 0.53 ? [one, two] : [two, one];
      const dropped = random() < 0.4 ? 1 : 0;
      winner.matchWins++;
      winner.matchPoints += 3;
      winner.gameWins += 2;
      winner.gameLosses += dropped;
      loser.matchLosses++;
      loser.gameWins += dropped;
      loser.gameLosses += 2;
    }
  }
  return { standings, field: field(), pair };
}

// Eleven rounds suit 2,048 players. Sixteen is the most one phase can have.
for (const round of [11, 16]) {
  const { standings, field, pair } = playSwiss(2048, round - 1);
  expect(new Set(standings().map((row) => row.tiebreakId)).size).toBe(2048);
  test(`2048, pairing round ${round}`, async ({ bench }) => {
    await bench(`2048, pairing round ${round}`, () => {
      pair(field, round);
    }).run();
  });
  test(`2048, ranking after round ${round - 1}`, async ({ bench }) => {
    await bench(`2048, ranking after round ${round - 1}`, () => {
      standings();
    }).run();
  });
}

// A full field drafting in pods of eight, pairing its third round.
test("2048 in 256 draft pods", async ({ bench }) => {
  const ids = Array.from(
    { length: 2048 },
    (_, i) => String(i) as Id<"tournamentRegistrations">,
  );
  const field: RankedRegistration[] = ids.map((_id, i) => ({
    registration: { _id } as Doc<"tournamentRegistrations">,
    standingRank: i + 1,
    matchPoints: 3 * (i % 3),
    opponentMatchWinPct: 0,
    gameWinPct: 0,
    opponentGameWinPct: 0,
    tiebreakRandom: 0,
    tiebreakId: _id,
    opponentIds: new Set(),
    byeCount: 0,
  }));
  const seats = ids.map((registrationId, i) => ({
    registrationId,
    podNumber: Math.floor(i / 8) + 1,
    seatNumber: (i % 8) + 1,
  })) as Doc<"draftSeats">[];
  const run = () =>
    buildPodPairings(field, seats, {
      seed: 1,
      roundNumber: 3,
      roundInDraft: 3,
      finalRound: false,
      powerPairFinalRound: false,
    });
  expect(run()).toHaveLength(1024);
  await bench("2048 in 256 draft pods", () => {
    run();
  }).run();
});
