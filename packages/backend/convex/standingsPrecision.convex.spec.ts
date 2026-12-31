/// <reference types="vite/client" />

// Opponent-average tiebreakers are compared as exact values (CONTEXT.md
// "Tiebreakers"). Averaging per-opponent floating-point percentages used to
// leave a last-bit difference between two players whose opponents had the
// same records but were met in a different order — enough for OMW% to "beat"
// a player that the next tiebreaker, GWP, should have ranked first. These
// specs pin the expected order with an independent exact-rational oracle,
// cover every opponent order, and drive the same collision through real
// rounds into a top-X cut and the pairing order.
import { expect, test } from "vitest";

import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { cutoffPartition } from "./model/cutoffs";
import { rankedRegistrationsForPairing } from "./model/pairing";
import { activeRegistrations } from "./model/registrations";
import {
  comparableFromStats,
  compareStandingRows,
  type PlayerStats,
} from "./model/standings";
import { organizerIdentity, seedTournamentWithPlayers } from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

type RegistrationId = Id<"tournamentRegistrations">;
type StatsMap = Map<RegistrationId, PlayerStats>;

// ---------------------------------------------------------------------------
// Independent oracle: exact rationals, MTR Appendix C definitions, written
// from CONTEXT.md rather than from model/standings.ts.
// ---------------------------------------------------------------------------

type Ratio = { n: bigint; d: bigint };

const FLOOR: Ratio = { n: 33n, d: 100n };

function ratio(n: number, d: number): Ratio {
  return d <= 0 ? { n: 0n, d: 1n } : { n: BigInt(n), d: BigInt(d) };
}

function compareRatio(left: Ratio, right: Ratio) {
  const l = left.n * right.d;
  const r = right.n * left.d;
  return l < r ? -1 : l > r ? 1 : 0;
}

function floored(value: Ratio) {
  return compareRatio(value, FLOOR) < 0 ? FLOOR : value;
}

function mean(values: Ratio[]): Ratio {
  if (values.length === 0) {
    return FLOOR;
  }
  let sum: Ratio = { n: 0n, d: 1n };
  for (const value of values) {
    sum = { n: sum.n * value.d + value.n * sum.d, d: sum.d * value.d };
  }
  return { n: sum.n, d: sum.d * BigInt(values.length) };
}

function oracleFeedMatchWin(stats: PlayerStats): Ratio {
  const played =
    stats.matchWins + stats.matchLosses + stats.matchDraws - stats.byeCount;
  return ratio(stats.matchPoints - 3 * stats.byeCount, 3 * played);
}

function oracleFeedGameWin(stats: PlayerStats): Ratio {
  const played =
    stats.gameWins + stats.gameLosses + stats.gameDraws - stats.byeGameWins;
  return ratio(
    3 * (stats.gameWins - stats.byeGameWins) + stats.gameDraws,
    3 * played,
  );
}

function oracleOwnGameWin(stats: PlayerStats): Ratio {
  const played = stats.gameWins + stats.gameLosses + stats.gameDraws;
  return floored(ratio(3 * stats.gameWins + stats.gameDraws, 3 * played));
}

function oracleRanking(stats: StatsMap): RegistrationId[] {
  const keyed = [...stats.values()].map((player) => {
    const opponents = player.opponentIds.map((id) => stats.get(id)!);
    return {
      id: player.registration._id,
      points: player.matchPoints,
      omw: mean(opponents.map((o) => floored(oracleFeedMatchWin(o)))),
      gwp: oracleOwnGameWin(player),
      ogw: mean(opponents.map((o) => floored(oracleFeedGameWin(o)))),
      random: player.tiebreakRandom,
    };
  });
  keyed.sort(
    (left, right) =>
      right.points - left.points ||
      compareRatio(right.omw, left.omw) ||
      compareRatio(right.gwp, left.gwp) ||
      compareRatio(right.ogw, left.ogw) ||
      right.random - left.random ||
      left.id.localeCompare(right.id),
  );
  return keyed.map(({ id }) => id);
}

function implementationRanking(stats: StatsMap, order: PlayerStats[]) {
  return [...order]
    .sort((left, right) =>
      compareStandingRows(
        comparableFromStats(left, stats),
        comparableFromStats(right, stats),
      ),
    )
    .map((player) => player.registration._id);
}

// ---------------------------------------------------------------------------
// Synthetic stats
// ---------------------------------------------------------------------------

type Record = {
  id: string;
  wins: number;
  losses: number;
  draws?: number;
  gameWins: number;
  gameLosses: number;
  gameDraws?: number;
  opponents?: string[];
  random?: number;
};

function playerStats(record: Record): PlayerStats {
  const draws = record.draws ?? 0;
  return {
    registration: {
      _id: record.id as RegistrationId,
      tiebreakRandom: record.random ?? 0,
    } as Doc<"tournamentRegistrations">,
    matchPoints: 3 * record.wins + draws,
    matchWins: record.wins,
    matchLosses: record.losses,
    matchDraws: draws,
    gameWins: record.gameWins,
    gameLosses: record.gameLosses,
    gameDraws: record.gameDraws ?? 0,
    opponentIds: (record.opponents ?? []) as RegistrationId[],
    byeCount: 0,
    byeGameWins: 0,
    missedRoundCount: 0,
    tiebreakRandom: record.random ?? 0,
  };
}

function statsMap(records: Record[]): StatsMap {
  return new Map(
    records.map((record) => [record.id as RegistrationId, playerStats(record)]),
  );
}

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) {
    return [items];
  }
  return items.flatMap((item, index) =>
    permutations([...items.slice(0, index), ...items.slice(index + 1)]).map(
      (rest) => [item, ...rest],
    ),
  );
}

// Deterministic PRNG so the generated fields are reproducible.
function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(items: T[], random: () => number) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
}

// The audit's case: two six-point players whose opponents' floored MWPs are
// [0.33, 0.33, 4/9] and [0.33, 4/9, 0.33]. Equal OMW%, so GWP decides: the
// 5/7 player ranks first, even though the 50% player wins the random tiebreak.
const AUDIT_FIELD: Record[] = [
  // 4/9: a win, a draw, and a loss.
  { id: "x", wins: 1, draws: 1, losses: 1, gameWins: 3, gameLosses: 3 },
  // Floored opponents: no match points in three rounds.
  ...["f1", "f2", "f3", "f4"].map((id) => ({
    id,
    wins: 0,
    losses: 3,
    gameWins: 0,
    gameLosses: 6,
  })),
  {
    id: "fiftyPct",
    wins: 2,
    losses: 1,
    gameWins: 4,
    gameLosses: 4,
    opponents: ["f1", "x", "f2"],
    random: 2,
  },
  {
    id: "fiveSevenths",
    wins: 2,
    losses: 1,
    gameWins: 5,
    gameLosses: 2,
    opponents: ["f3", "f4", "x"],
    random: 1,
  },
];

test("equal opponent averages tie whatever order the opponents were met in", () => {
  const stats = statsMap(AUDIT_FIELD);
  const fiftyPct = stats.get("fiftyPct" as RegistrationId)!;
  const fiveSevenths = stats.get("fiveSevenths" as RegistrationId)!;

  const opponentOrders = permutations(["f3", "f4", "x"]) as RegistrationId[][];
  const omwBits = new Set<number>();
  const ogwBits = new Set<number>();
  for (const opponentIds of opponentOrders) {
    const comparable = comparableFromStats(
      { ...fiveSevenths, opponentIds },
      stats,
    );
    omwBits.add(comparable.opponentMatchWinPct);
    ogwBits.add(comparable.opponentGameWinPct);
  }
  for (const opponentIds of permutations(["f1", "f2", "x"])) {
    const comparable = comparableFromStats(
      { ...fiftyPct, opponentIds: opponentIds as RegistrationId[] },
      stats,
    );
    omwBits.add(comparable.opponentMatchWinPct);
    ogwBits.add(comparable.opponentGameWinPct);
  }
  // Same multiset of opponent percentages, one double for all twelve orders.
  expect([...omwBits]).toHaveLength(1);
  expect([...ogwBits]).toHaveLength(1);

  // Every pairing of opponent orders, from either input order, ranks the 5/7
  // player first — the order the exact oracle gives.
  for (const leftOrder of permutations(["f1", "f2", "x"])) {
    for (const rightOrder of opponentOrders) {
      const permuted: StatsMap = new Map(stats);
      permuted.set("fiftyPct" as RegistrationId, {
        ...fiftyPct,
        opponentIds: leftOrder as RegistrationId[],
      });
      permuted.set("fiveSevenths" as RegistrationId, {
        ...fiveSevenths,
        opponentIds: rightOrder,
      });
      const expected = oracleRanking(permuted);
      expect(expected.indexOf("fiveSevenths" as RegistrationId)).toBeLessThan(
        expected.indexOf("fiftyPct" as RegistrationId),
      );
      const players = [...permuted.values()];
      expect(implementationRanking(permuted, players)).toEqual(expected);
      expect(implementationRanking(permuted, players.reverse())).toEqual(
        expected,
      );
    }
  }
});

// Generated fields whose tied players share a multiset of opponents met in
// different orders: the ranking must equal the exact oracle under every
// shuffle of the opponent lists and the input order, and the comparator must
// be a consistent total order over the comparables it produces.
test("rankings match the exact oracle for any opponent and input order", () => {
  const random = mulberry32(20261212);
  for (let field = 0; field < 300; field += 1) {
    const rounds = 3 + Math.floor(random() * 3);
    const pool: Record[] = Array.from({ length: 8 }, (_, index) => {
      const wins = Math.floor(random() * (rounds + 1));
      const draws = Math.floor(random() * (rounds - wins + 1));
      const gameWins = 2 * wins + Math.floor(random() * 2);
      return {
        id: `o${index}`,
        wins,
        draws,
        losses: rounds - wins - draws,
        gameWins,
        gameLosses: 2 * (rounds - wins) + Math.floor(random() * 3),
        gameDraws: Math.floor(random() * 2),
      };
    });
    const ranked: Record[] = [];
    for (let player = 0; player < 6; player += 1) {
      const opponents = shuffled(
        pool.map(({ id }) => id),
        random,
      ).slice(0, rounds);
      const gameLosses = 1 + Math.floor(random() * 4);
      ranked.push({
        id: `p${player}`,
        // Two shared records so ties on match points are common.
        wins: player % 2 === 0 ? rounds - 1 : rounds - 2,
        losses: player % 2 === 0 ? 1 : 2,
        gameWins: 2 * rounds - 1 + Math.floor(random() * 2),
        gameLosses,
        // Half the players reuse the previous player's opponents, reordered:
        // the same exact OMW%/OGW% reached by a different summation order.
        opponents:
          player % 3 === 2 && ranked.length > 0
            ? shuffled(ranked[ranked.length - 1].opponents!, random)
            : opponents,
        random: Math.floor(random() * 4),
      });
    }

    const stats = statsMap([...pool, ...ranked]);
    const expected = oracleRanking(stats);
    for (let trial = 0; trial < 4; trial += 1) {
      const reordered: StatsMap = new Map(
        [...stats].map(([id, player]) => [
          id,
          { ...player, opponentIds: shuffled(player.opponentIds, random) },
        ]),
      );
      expect(
        implementationRanking(
          reordered,
          shuffled([...reordered.values()], random),
        ),
      ).toEqual(expected);
    }

    const comparables = [...stats.values()].map((player) =>
      comparableFromStats(player, stats),
    );
    for (const a of comparables) {
      for (const b of comparables) {
        const forward = Math.sign(compareStandingRows(a, b));
        const backward = Math.sign(compareStandingRows(b, a));
        expect(forward + backward === 0).toBe(true);
        for (const c of comparables) {
          if (compareStandingRows(a, b) < 0 && compareStandingRows(b, c) < 0) {
            expect(compareStandingRows(a, c)).toBeLessThan(0);
          }
        }
      }
    }
  }
});

// ---------------------------------------------------------------------------
// Through real rounds: the same collision decides a top-6 cut and the order
// pairing reads the standings back in.
// ---------------------------------------------------------------------------

// Fourteen players, four Swiss rounds, organizer-made pairings. Names:
// C goes 4-0; A and B go 3-1; G1-G4 go 3-1 against a 4-0 player and so clear
// A and B on OMW%; X goes 2-2 (MWP 1/2); F1-F6 score at most one win (MWP
// floored at 0.33). A meets X in round 1, B meets X in round 4, so both face
// opponents whose MWPs are {1/2, 0.33, 0.33, 0.33} — equal OMW% that used to
// come out one ulp higher for A. GWP then decides: B 7/9 beats A 7/12. The
// seeded random favors A, so only the exact comparison puts B in the cut.
const PLAYERS = [
  "C",
  "A",
  "B",
  "X",
  "F1",
  "F2",
  "F3",
  "F4",
  "F5",
  "F6",
  "G1",
  "G2",
  "G3",
  "G4",
] as const;
type Player = (typeof PLAYERS)[number];

// [winner, loser, winner's games, loser's games]
type Result = [Player, Player, number, number];
const SCHEDULE: Result[][] = [
  [
    ["A", "X", 2, 1],
    ["B", "F4", 2, 0],
    ["C", "G1", 2, 0],
    ["G2", "F1", 2, 0],
    ["G3", "F2", 2, 0],
    ["G4", "F3", 2, 0],
    ["F5", "F6", 2, 0],
  ],
  [
    ["A", "F1", 2, 1],
    ["B", "F5", 2, 0],
    ["X", "F2", 2, 0],
    ["C", "G2", 2, 0],
    ["G1", "F3", 2, 0],
    ["G3", "F4", 2, 0],
    ["G4", "F6", 2, 0],
  ],
  [
    ["A", "F2", 2, 1],
    ["F6", "B", 2, 1],
    ["X", "F3", 2, 0],
    ["C", "G3", 2, 0],
    ["G4", "F1", 2, 0],
    ["G1", "F4", 2, 0],
    ["G2", "F5", 2, 0],
  ],
  [
    ["F3", "A", 2, 1],
    ["B", "X", 2, 0],
    ["C", "G4", 2, 0],
    ["G1", "F1", 2, 0],
    ["G2", "F2", 2, 0],
    ["F4", "F5", 2, 0],
    ["G3", "F6", 2, 0],
  ],
];

test("an order-only OMW% difference cannot decide a top-X cut or pairing order", async () => {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Tiebreak Precision Event",
    playerNames: [...PLAYERS],
    playerCount: PLAYERS.length,
    autoPublishPairings: false,
    // Player 2 (A) outranks player 3 (B) on the residual random tiebreak.
    tiebreak: "descending",
    phases: [
      {
        phaseOrder: 1,
        phaseRoundMode: "fixed",
        phaseTotalRounds: SCHEDULE.length,
        phaseCutoff: { kind: "top_X_players", playerCount: 6 },
      },
      {
        phaseOrder: 2,
        phaseType: "single_elimination",
        phaseRoundMode: "fixed",
        phaseTotalRounds: 3,
      },
    ],
  });
  const id = (player: Player) => registrationIds[PLAYERS.indexOf(player)];
  const nameOf = new Map(PLAYERS.map((player) => [id(player), player]));
  const organizer = t.withIdentity(organizerIdentity);

  let roundId: Id<"tournamentRounds"> = await organizer.mutation(
    api.tournaments.rounds.startTournament,
    { tournamentId },
  );
  for (const [index, results] of SCHEDULE.entries()) {
    if (index > 0) {
      roundId = await organizer.mutation(
        api.tournaments.rounds.generateNextRound,
        { tournamentId },
      );
    }
    for (const { match } of await organizer.query(
      api.tournaments.rounds.listRoundPairings,
      { roundId },
    )) {
      await organizer.mutation(api.tournaments.rounds.breakPairing, {
        matchId: match._id,
      });
    }
    for (const [winner, loser, winnerGames, loserGames] of results) {
      const matchId = await organizer.mutation(
        api.tournaments.rounds.pairPlayers,
        {
          roundId,
          playerOneRegistrationId: id(winner),
          playerTwoRegistrationId: id(loser),
        },
      );
      await organizer.mutation(api.tournaments.rounds.recordMatchResult, {
        matchId,
        playerOneRegistrationId: id(winner),
        playerTwoRegistrationId: id(loser),
        playerOneGameWins: winnerGames,
        playerTwoGameWins: loserGames,
      });
    }
    await organizer.mutation(api.tournaments.rounds.completeRound, {
      roundId,
    });
  }
  const finalSwissRoundId = roundId;

  const standings = await organizer.query(
    api.tournaments.rounds.listRoundStandings,
    { roundId: finalSwissRoundId },
  );
  const rows = new Map(
    standings.map(({ standing }) => [nameOf.get(standing.playerId)!, standing]),
  );
  expect(rows.get("A")!.matchPoints).toBe(9);
  expect(rows.get("B")!.matchPoints).toBe(9);
  expect(rows.get("A")!.gameWinPct).toBeCloseTo(7 / 12, 12);
  expect(rows.get("B")!.gameWinPct).toBeCloseTo(7 / 9, 12);

  // Independent expected ranking: C (12 points); the four G players (9
  // points, OMW% 0.4975 from facing C) in any order among themselves; then B
  // on GWP over A; then X and the F players below.
  const order = standings.map(({ standing }) => nameOf.get(standing.playerId)!);
  expect(order[0]).toBe("C");
  expect(new Set(order.slice(1, 5))).toEqual(new Set(["G1", "G2", "G3", "G4"]));
  expect(order.slice(5, 7)).toEqual(["B", "A"]);

  const exportArgs = {
    tournamentId,
    roundId: finalSwissRoundId,
    scope: "phase",
    requestKey: "preview",
  } as const;
  const preview = await organizer.query(
    api.tournaments.rounds.getStandingsCsv,
    exportArgs,
  );
  const csv = await organizer.query(api.tournaments.rounds.getStandingsCsv, {
    ...exportArgs,
    requestKey: "download",
    expectedToken: preview!.token,
  });
  expect(csv?.rows?.slice(5, 7)).toMatchObject([
    { rank: 6, player: "B #3" },
    { rank: 7, player: "A #2" },
  ]);

  const { qualifierIds, pairingOrderIds } = await t.run(async (ctx) => {
    const tournament = (await ctx.db.get("tournaments", tournamentId))!;
    const phase = await ctx.db
      .query("tournamentPhases")
      .withIndex("by_tournamentId_and_phaseOrder", (q) =>
        q.eq("tournamentId", tournamentId).eq("phaseOrder", 1),
      )
      .unique();
    const partition = await cutoffPartition(
      ctx,
      tournament._id,
      finalSwissRoundId,
      phase!.phaseCutoff!,
    );
    const pairingOrder = await rankedRegistrationsForPairing(ctx, {
      registrations: await activeRegistrations(ctx, tournamentId),
      previousRoundId: finalSwissRoundId,
    });
    return {
      qualifierIds: partition.qualifiers.map(({ _id }) => _id),
      pairingOrderIds: pairingOrder.map(({ registration }) => registration._id),
    };
  });
  expect(
    new Set(qualifierIds.map((qualifier) => nameOf.get(qualifier))),
  ).toEqual(new Set(["C", "G1", "G2", "G3", "G4", "B"]));
  const pairingNames = pairingOrderIds.map((player) => nameOf.get(player));
  expect(pairingNames.indexOf("B")).toBeLessThan(pairingNames.indexOf("A"));
  expect(pairingNames).toEqual(order);

  // Applying the cut seeds the bracket from the same order: B enters as the
  // sixth seed and A is eliminated.
  const bracketRoundId = await organizer.mutation(
    api.tournaments.rounds.generateNextRound,
    { tournamentId },
  );
  const bracketPlayers = (
    await organizer.query(api.tournaments.rounds.listRoundPairings, {
      roundId: bracketRoundId,
    })
  ).flatMap(({ players }) =>
    players.map(({ playerId }) => nameOf.get(playerId)),
  );
  expect(new Set(bracketPlayers)).toEqual(
    new Set(["C", "G1", "G2", "G3", "G4", "B"]),
  );

  // Equal exact OMW% is stored as the identical double, bit for bit.
  expect(
    Object.is(
      rows.get("A")!.opponentMatchWinPct,
      rows.get("B")!.opponentMatchWinPct,
    ),
  ).toBe(true);
  expect(rows.get("B")!.opponentMatchWinPct).toBe(0.3725);
});

test("distinct exact OGW percentages can share the same display double", () => {
  const games = [
    49, 51, 52, 53, 55, 57, 58, 59, 61, 62, 64, 65, 67, 69, 71, 73,
  ];
  const field = (id: string, wins: number[], random: number): Record[] => [
    {
      id,
      wins: 8,
      losses: 8,
      gameWins: 32,
      gameLosses: 32,
      random,
      opponents: games.map((_, i) => id + i),
    },
    ...wins.map((gameWins, i) => ({
      id: id + i,
      wins: 8,
      losses: 8,
      gameWins,
      gameLosses: games[i] - gameWins,
    })),
  ];
  const stats = statsMap([
    ...field(
      "A",
      [24, 25, 26, 28, 31, 30, 27, 32, 29, 29, 31, 31, 34, 34, 34, 33],
      1,
    ),
    ...field(
      "B",
      [24, 26, 26, 25, 24, 27, 30, 26, 31, 32, 33, 34, 32, 34, 37, 40],
      0,
    ),
  ]);
  const players = ["A", "B"].map((id) => stats.get(id as RegistrationId)!);
  const [a, b] = players.map((player) => comparableFromStats(player, stats));
  expect(a.opponentGameWinPct).toBe(b.opponentGameWinPct);
  expect(oracleRanking(stats).filter((id) => id === "A" || id === "B")).toEqual(
    ["B", "A"],
  );
  expect(implementationRanking(stats, players)).toEqual(["B", "A"]);
});

// The single rounding is to the nearest double: for a lone fraction it must
// match the correctly rounded quotient JavaScript division gives.
test("a single percentage rounds exactly like direct division", () => {
  for (let games = 1; games <= 60; games += 1) {
    for (let gameWins = 0; gameWins <= games; gameWins += 1) {
      for (const gameDraws of [0, Math.min(1, games - gameWins)]) {
        const stats = playerStats({
          id: "solo",
          wins: 0,
          losses: 0,
          gameWins,
          gameDraws,
          gameLosses: games - gameWins - gameDraws,
        });
        const { gameWinPct } = comparableFromStats(stats, new Map());
        expect(gameWinPct).toBe(
          Math.max(0.33, (3 * gameWins + gameDraws) / (3 * games)),
        );
      }
    }
  }
});
