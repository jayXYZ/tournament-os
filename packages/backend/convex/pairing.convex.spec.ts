/// <reference types="vite/client" />

import { expect, test } from "vitest";

import type { Doc, Id } from "./_generated/dataModel";
import {
  buildSingleEliminationPairings,
  buildSwissPairings,
  type PairingOptions,
  type Pairing,
  type RankedRegistration,
} from "./model/pairing";
import {
  planSingleEliminationPairings,
  singleEliminationRoundName,
} from "./model/singleElimination";

function seededRegistrations(count: number) {
  return Array.from(
    { length: count },
    (_, index) =>
      ({
        _id: `seed-${index + 1}` as unknown as Id<"tournamentRegistrations">,
      }) as Doc<"tournamentRegistrations">,
  );
}

function bracketKeys(registrations: Doc<"tournamentRegistrations">[]) {
  return buildSingleEliminationPairings(registrations).map((pairing) => [
    pairing.playerOne._id,
    pairing.playerTwo?._id,
  ]);
}

test("an eight-player bracket uses the standard seeding order", () => {
  expect(bracketKeys(seededRegistrations(8))).toEqual([
    ["seed-1", "seed-8"],
    ["seed-4", "seed-5"],
    ["seed-2", "seed-7"],
    ["seed-3", "seed-6"],
  ]);
});

test("smaller power-of-two brackets are standard-seeded too", () => {
  expect(bracketKeys(seededRegistrations(4))).toEqual([
    ["seed-1", "seed-4"],
    ["seed-2", "seed-3"],
  ]);
  expect(bracketKeys(seededRegistrations(2))).toEqual([["seed-1", "seed-2"]]);
});

// A short field plays the smallest power-of-two bracket that fits, with the
// unfilled lowest seats' scheduled opponents — the highest seeds — taking
// first-round byes (CONTEXT.md "Bracket"). An `undefined` second key below is
// such a bye.
test("a short field gives the top seeds first-round byes", () => {
  expect(bracketKeys(seededRegistrations(3))).toEqual([
    ["seed-1", undefined],
    ["seed-2", "seed-3"],
  ]);
  expect(bracketKeys(seededRegistrations(6))).toEqual([
    ["seed-1", undefined],
    ["seed-4", "seed-5"],
    ["seed-2", undefined],
    ["seed-3", "seed-6"],
  ]);
  const fiveOfEight = buildSingleEliminationPairings(seededRegistrations(5));
  expect(
    fiveOfEight.map((pairing) => [
      pairing.playerOne._id,
      pairing.playerTwo?._id,
    ]),
  ).toEqual([
    ["seed-1", undefined],
    ["seed-4", "seed-5"],
    ["seed-2", undefined],
    ["seed-3", undefined],
  ]);
  expect(fiveOfEight.map((pairing) => pairing.isBye)).toEqual([
    true,
    false,
    true,
    true,
  ]);
});

test("a bracket refuses a field of fewer than two players", () => {
  for (const size of [0, 1]) {
    expect(() =>
      buildSingleEliminationPairings(seededRegistrations(size)),
    ).toThrow("at least two seeded players");
  }
});

test("bracket rounds are named from their structural position", () => {
  expect(singleEliminationRoundName(1)).toBe("Finals");
  expect(singleEliminationRoundName(2)).toBe("Semifinals");
  expect(singleEliminationRoundName(3)).toBe("Quarterfinals");
  expect(singleEliminationRoundName(4)).toBe("Round of 16");
  expect(singleEliminationRoundName(5)).toBe("Round of 32");
});

// Minimal registration factory for the walkover planner: only _id and
// participationStatus matter.
function seat(id: string, status: "active" | "dropped" = "active") {
  return {
    _id: id as unknown as Id<"tournamentRegistrations">,
    participationStatus: status,
  } as Doc<"tournamentRegistrations">;
}

function planKeys(pairings: Pairing[]): string[] {
  return pairings.map((pairing) =>
    pairing.isBye
      ? `bye:${pairing.playerOne._id}`
      : `${pairing.playerOne._id}v${pairing.playerTwo?._id}`,
  );
}

test("bracket advancement pairs adjacent live seats", () => {
  expect(
    planKeys(
      planSingleEliminationPairings([
        seat("a"),
        seat("b"),
        seat("c"),
        seat("d"),
      ]),
    ),
  ).toEqual(["avb", "cvd"]);
});

test("a departed seat-holder's scheduled opponent receives a walkover Bye", () => {
  expect(
    planKeys(
      planSingleEliminationPairings([
        seat("a", "dropped"),
        seat("b"),
        seat("c"),
        seat("d", "dropped"),
      ]),
    ),
  ).toEqual(["bye:b", "bye:c"]);
});

test("a seat pair with no live player advances nobody, chaining the walkover", () => {
  // The empty pair produces no match at all; the lone trailing seat is one
  // whose scheduled opponent's seat emptied a round earlier.
  expect(
    planKeys(
      planSingleEliminationPairings([
        seat("a", "dropped"),
        seat("b", "dropped"),
        seat("c"),
        seat("d"),
      ]),
    ),
  ).toEqual(["cvd"]);
  expect(planKeys(planSingleEliminationPairings([seat("c")]))).toEqual([
    "bye:c",
  ]);
  expect(planSingleEliminationPairings([seat("c", "dropped")])).toEqual([]);
});

// Minimal RankedRegistration factory: only _id on the registration
// and the standings/history fields the matcher reads actually matter.
function ranked(
  id: string,
  options: {
    points?: number;
    // Standing position among equals: lower ranks higher, mapped onto the
    // descending tiebreakRandom comparator term.
    position?: number;
    gameWinPct?: number;
    opponents?: string[];
    byeCount?: number;
  } = {},
): RankedRegistration {
  return {
    registration: {
      _id: id as unknown as Id<"tournamentRegistrations">,
    } as Doc<"tournamentRegistrations">,
    matchPoints: options.points ?? 0,
    opponentMatchWinPct: 0,
    gameWinPct: options.gameWinPct ?? 0,
    opponentGameWinPct: 0,
    tiebreakRandom: 1000 - (options.position ?? 0),
    tiebreakId: id,
    opponentIds: new Set(
      (options.opponents ?? []).map(
        (opponent) => opponent as unknown as Id<"tournamentRegistrations">,
      ),
    ),
    byeCount: options.byeCount ?? 0,
  };
}

const POWER_PAIR_FINAL: PairingOptions = {
  seed: 1,
  roundNumber: 4,
  finalRound: true,
  powerPairFinalRound: true,
};

test("a display tie preserves the exact standings order for byes and power pairing", () => {
  const field = ["a", "b", "c", "d", "e"].map((id, index) => ({
    ...ranked(id, { position: 5 - index }),
    standingRank: index + 1,
  }));
  const pairs = buildSwissPairings(field.reverse(), POWER_PAIR_FINAL);
  expect(pairs.find((pair) => pair.isBye)?.playerOne._id).toBe("e");
  expect(orderedKeys(pairs)).toEqual(["a|b", "c|d"]);
});

function pairKey(pairing: Pairing): string {
  return [pairing.playerOne._id, pairing.playerTwo?._id]
    .filter(Boolean)
    .sort()
    .join("|");
}

function orderedKeys(pairings: Pairing[]): string[] {
  return pairings.filter((pairing) => !pairing.isBye).map(pairKey);
}

test("avoids a rematch the old greedy pass would have made", () => {
  // C and D have already played. Greedy pairs A-B first, stranding C-D into a
  // rematch; the matcher can pair A-C and B-D instead.
  const players = [
    ranked("A", { position: 1 }),
    ranked("B", { position: 2 }),
    ranked("C", { position: 3, opponents: ["D"] }),
    ranked("D", { position: 4, opponents: ["C"] }),
  ];

  const pairings = buildSwissPairings(players, POWER_PAIR_FINAL);

  expect(pairings).toHaveLength(2);
  expect(pairings.every((pairing) => !pairing.isBye)).toBe(true);
  expect(orderedKeys(pairings)).not.toContain("C|D");
});

test("forces a float-down rather than repeating a pairing", () => {
  // A has played everyone in its bracket except F, so A must float to F.
  const players = [
    ranked("A", { points: 6, position: 1, opponents: ["B", "C", "D", "E"] }),
    ranked("B", { points: 6, position: 2, opponents: ["A"] }),
    ranked("C", { points: 6, position: 3, opponents: ["A"] }),
    ranked("D", { points: 6, position: 4, opponents: ["A"] }),
    ranked("E", { points: 6, position: 5, opponents: ["A"] }),
    ranked("F", { points: 3, position: 6 }),
  ];

  const pairings = buildSwissPairings(players, POWER_PAIR_FINAL);
  const keys = orderedKeys(pairings);

  expect(keys).toContain("A|F");
  expect(new Set(keys).size).toBe(keys.length);
});

test("gracefully minimizes rematches when none can be avoided", () => {
  // A saturated four-player field (everyone has played everyone): no
  // rematch-free pairing exists, so the matcher must still pair everyone.
  const players = [
    ranked("A", { position: 1, opponents: ["B", "C", "D"] }),
    ranked("B", { position: 2, opponents: ["A", "C", "D"] }),
    ranked("C", { position: 3, opponents: ["A", "B", "D"] }),
    ranked("D", { position: 4, opponents: ["A", "B", "C"] }),
  ];

  const pairings = buildSwissPairings(players, POWER_PAIR_FINAL);

  expect(pairings).toHaveLength(2);
  const ids = pairings.flatMap((pairing) => [
    pairing.playerOne._id,
    pairing.playerTwo?._id,
  ]);
  expect(new Set(ids).size).toBe(4);
});

test("gives the bye to the lowest-ranked player without one", () => {
  // E is lowest by standings but already had a bye, so D floats into the bye.
  const players = [
    ranked("A", { position: 1 }),
    ranked("B", { position: 2 }),
    ranked("C", { position: 3 }),
    ranked("D", { position: 4 }),
    ranked("E", { position: 5, byeCount: 1 }),
  ];

  const pairings = buildSwissPairings(players, {
    seed: 5,
    roundNumber: 2,
    finalRound: false,
    powerPairFinalRound: true,
  });

  const bye = pairings.find((pairing) => pairing.isBye);
  expect(bye?.playerOne._id).toBe("D");
  expect(pairings.filter((pairing) => pairing.isBye)).toHaveLength(1);
});

test("is deterministic for a seed and varies by round", () => {
  const field = () =>
    Array.from({ length: 8 }, (_, index) =>
      ranked(`P${index}`, { position: index + 1 }),
    );
  const options: PairingOptions = {
    seed: 42,
    roundNumber: 1,
    finalRound: false,
    powerPairFinalRound: true,
  };

  const first = orderedKeys(buildSwissPairings(field(), options));
  const repeat = orderedKeys(buildSwissPairings(field(), options));
  const nextRound = orderedKeys(
    buildSwissPairings(field(), { ...options, roundNumber: 2 }),
  );

  expect(repeat).toEqual(first);
  expect(nextRound).not.toEqual(first);
});

test("final-round power pairing makes the top table decisive", () => {
  // Same record, distinct game-win percentages → standings order A,B,C,D.
  const field = () => [
    ranked("A", { points: 6, position: 1, gameWinPct: 0.9 }),
    ranked("B", { points: 6, position: 2, gameWinPct: 0.8 }),
    ranked("C", { points: 6, position: 3, gameWinPct: 0.7 }),
    ranked("D", { points: 6, position: 4, gameWinPct: 0.6 }),
  ];

  const powerPaired = buildSwissPairings(field(), POWER_PAIR_FINAL);
  expect(orderedKeys(powerPaired)).toContain("A|B");

  // With the strict-MTR toggle off, some seed must break the A-B top table,
  // proving the within-bracket randomization actually mixes the bracket.
  const someSeedSplitsTopTwo = Array.from({ length: 50 }, (_, seed) =>
    orderedKeys(
      buildSwissPairings(field(), {
        seed,
        roundNumber: 4,
        finalRound: true,
        powerPairFinalRound: false,
      }),
    ),
  ).some((keys) => !keys.includes("A|B"));
  expect(someSeedSplitsTopTwo).toBe(true);
});

test.each([8, 10])(
  "round %i floats the entire leading group to avoid repeats",
  (size) => {
    const field = Array.from({ length: size * 2 }, (_, i) =>
      ranked(String(i), {
        position: i,
        points: (i < size ? 3 : 1) * (size - 1),
        opponents:
          i < size
            ? Array.from({ length: size - 1 }, (_, j) => "D" + ((i + j) % size))
            : Array.from({ length: size }, (_, j) => String(size + j)).filter(
                (id) => id !== String(i),
              ),
      }),
    );
    const pairs = buildSwissPairings(field, {
      ...POWER_PAIR_FINAL,
      roundNumber: size,
    });
    expect(
      pairs.filter((pair) => Number(pair.playerOne._id) >= size).map(pairKey),
    ).toEqual([]);
    expect(pairs).toHaveLength(size);
  },
);

// Enumerate complete pairings independently of the production graph search.
// The player IDs here are indices into an immutable history fixture.
function minimumRepeats(opponents: string[][], ids: string[]): number {
  if (!ids.length) return 0;
  const [first, ...rest] = ids;
  let best = Infinity;
  for (const other of rest) {
    best = Math.min(
      best,
      Number(opponents[Number(first)].includes(other)) +
        minimumRepeats(
          opponents,
          rest.filter((id) => id !== other),
        ),
    );
    if (best === 0) break;
  }
  return best;
}

function history(n: number, met: (edge: number) => boolean) {
  const opponents: string[][] = Array.from({ length: n }, () => []);
  let edge = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (met(edge++)) {
        opponents[i].push(String(j));
        opponents[j].push(String(i));
      }
    }
  }
  return opponents;
}

test("Swiss matches the exhaustive minimum on all six-player histories", () => {
  const counts = [0, 0, 0, 0];
  for (let mask = 0; mask < 1 << 15; mask++) {
    const opponents = history(6, (edge) => (mask & (1 << edge)) !== 0);
    const field = opponents.map((prior, i) =>
      ranked(String(i), { position: i, opponents: prior }),
    );
    const pairs = buildSwissPairings(field, POWER_PAIR_FINAL);
    const repeats = pairs.filter((p) =>
      opponents[Number(p.playerOne._id)].includes(p.playerTwo!._id),
    ).length;
    const ids = pairs.flatMap((p) => [p.playerOne._id, p.playerTwo!._id]);
    const minimum = minimumRepeats(opponents, ["0", "1", "2", "3", "4", "5"]);
    if (
      pairs.length !== 3 ||
      pairs.some((p) => p.isBye) ||
      new Set(ids).size !== 6 ||
      repeats !== minimum
    )
      throw new Error(
        `Graph ${mask}: expected ${minimum} repeats, got ${planKeys(pairs)}`,
      );
    counts[minimum]++;
  }
  // Keep mixed unavoidable cases, including those with two forced repeats.
  expect(counts).toEqual([24823, 7753, 191, 1]);
});

test("seeded and power pairings attain the minimum after the prescribed bye", () => {
  let seed = 123;
  const minima = new Set<number>();
  for (let sample = 0; sample < 1000; sample++) {
    const n = 8 + (sample % 4);
    const density = (sample % 11) / 10;
    const opponents = history(n, () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32 < density;
    });
    // Rank by index, with tied score groups. Vary the suffix that already
    // received byes, including fields where everyone has had one.
    const eligible = Math.floor(sample / 4) % (n + 1);
    const bye = n % 2 ? String((eligible || n) - 1) : undefined;
    const field = opponents.map((prior, i) =>
      ranked(String(i), {
        position: i,
        points: 12 - 3 * Math.floor(i / 3),
        byeCount: Number(i >= eligible),
        opponents: prior,
      }),
    );
    const ids = opponents.map((_, i) => String(i)).filter((id) => id !== bye);
    const minimum = minimumRepeats(opponents, ids);
    minima.add(minimum);
    for (const finalRound of [false, true]) {
      const options = { ...POWER_PAIR_FINAL, seed, finalRound };
      const pairs = buildSwissPairings(field, options);
      const label = `sample ${sample}, finalRound=${finalRound}`;
      expect(
        planKeys(buildSwissPairings([...field].reverse(), options)),
        label,
      ).toEqual(planKeys(pairs));
      expect(
        pairs.filter((p) => p.isBye).map((p) => p.playerOne._id),
        label,
      ).toEqual(bye ? [bye] : []);
      const tables = pairs.filter((p) => !p.isBye);
      expect(
        tables.flatMap((p) => [p.playerOne._id, p.playerTwo!._id]).sort(),
        label,
      ).toEqual([...ids].sort());
      expect(
        tables.filter((p) =>
          opponents[Number(p.playerOne._id)].includes(p.playerTwo!._id),
        ),
        label,
      ).toHaveLength(minimum);
    }
  }
  expect([...minima].sort()).toEqual([0, 1, 2, 3, 4, 5]);
});

test("two odd groups of 127 fresh opponents force exactly one repeat", () => {
  // Everyone has played the entire other group. Each group can supply
  // 63 fresh tables, leaving one player on each side for a rematch.
  const ids = Array.from({ length: 254 }, (_, i) => String(i));
  const field = ids.map((id, i) =>
    ranked(id, {
      position: i,
      opponents: i < 127 ? ids.slice(127) : ids.slice(0, 127),
    }),
  );
  const pairs = buildSwissPairings(field, {
    ...POWER_PAIR_FINAL,
    roundNumber: 128,
  });
  expect(
    pairs.flatMap((p) => [p.playerOne._id, p.playerTwo!._id]).sort(),
  ).toEqual(ids.sort());
  const crossesGroups = (pair: Pairing) =>
    Number(pair.playerOne._id) < 127 !== Number(pair.playerTwo!._id) < 127;
  expect(pairs.filter(crossesGroups)).toHaveLength(1);
});

test("a 2048-player power pairing repairs a saturated tail deterministically", () => {
  const field = Array.from({ length: 2048 }, (_, i) =>
    ranked(String(i), {
      position: i,
      opponents:
        i < 1920
          ? []
          : Array.from({ length: 128 }, (_, j) => String(1920 + j)).filter(
              (id) => id !== String(i),
            ),
    }),
  );
  const pairs = buildSwissPairings(field, POWER_PAIR_FINAL);
  expect(pairs).toHaveLength(1024);
  expect(pairs.every((p) => Number(p.playerOne._id) < 1920)).toBe(true);
  expect(orderedKeys(buildSwissPairings(field, POWER_PAIR_FINAL))).toEqual(
    orderedKeys(pairs),
  );
});

test("after repairing a stranded table, use the closer fresh opponent when the other pair stays fresh", () => {
  // B can only play C. Greedy A-C strands B and forces a repair.
  // After giving C to B, A can play D instead of floating all the way to F.
  const players = ["A", "B", "C", "D", "E", "F"].map((id, position) =>
    ranked(id, {
      points: 15 - 3 * position,
      position,
      opponents: id === "B" ? ["A", "D", "E", "F"] : id === "C" ? [] : ["B"],
    }),
  );
  expect(orderedKeys(buildSwissPairings(players, POWER_PAIR_FINAL))).toEqual([
    "A|D",
    "B|C",
    "E|F",
  ]);
});
