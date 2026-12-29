import { expect, test } from "vitest";

import type { Doc, Id } from "./_generated/dataModel";
import { buildSwissPairings, type RankedRegistration } from "./model/pairing";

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
