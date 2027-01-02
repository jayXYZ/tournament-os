import { powerPairsFinalRound } from "@paper-pairings/shared/tournament-creation-utils";
import { playerSeatHistory, requireRound } from "./tournaments";
import { planTables } from "./fixedTables";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { materializeAwardedByeMatch } from "./matchResults";
import { MatchTallies, sliceAt, slicesFor } from "./matchTally";
import { type DraftSeat, draftSeats, podDraft } from "./draft";
import {
  phasesInOrder,
  requireResolvedPhaseTotalRounds,
  roundNumberInPhase,
} from "./phases";
import { createSeededRandom, pairingSeed, seededShuffle } from "./random";
import {
  compareStandingRows,
  standingsHistory,
  standingsInRankOrder,
} from "./standings";
import { numbersAutomatically } from "./startingTable";

export type PairingOptions = {
  // Stored tournament seed driving the within-bracket shuffle.
  seed: number;
  roundNumber: number;
  // True when this is the configured final round of the phase.
  finalRound: boolean;
  // When true, the final round power-pairs (orders brackets by tiebreakers)
  // instead of randomizing within each bracket.
  powerPairFinalRound: boolean;
  // Set when pairing one draft pod. Its first two rounds pair by seat.
  draft?: {
    roundInDraft: number;
    podSize: number;
    seatOf: ReadonlyMap<Id<"tournamentRegistrations">, number>;
  };
};

export type RankedRegistration = {
  standingRank?: number;
  registration: Doc<"tournamentRegistrations">;
  matchPoints: number;
  opponentMatchWinPct: number;
  gameWinPct: number;
  opponentGameWinPct: number;
  tiebreakRandom: number;
  tiebreakId: string;
  opponentIds: Set<Id<"tournamentRegistrations">>;
  byeCount: number;
};

export type Pairing = {
  playerOne: Doc<"tournamentRegistrations">;
  playerTwo?: Doc<"tournamentRegistrations">;
  isBye: boolean;
  // The pairing's 1-based seat position in a bracket round, set when the
  // plan may skip positions: a seat pair with no live player creates no
  // match, and the pairs after it must keep their own positions. Absent
  // where the plan's order is the seat order (the seeded first round).
  bracketSeat?: number;
};

// The standard bracket order for a power-of-two field (1v8, 4v5, 2v7, 3v6
// for eight, generalized): grown by repeatedly expanding each seed s in a
// round of n seats to the pair (s, n+1-s), so seed 1 meets the lowest seed
// and the top seeds stay in opposite halves through the final.
function standardBracketOrder(size: number): number[] {
  let seeds = [1];
  while (seeds.length < size) {
    const roundSize = seeds.length * 2;
    seeds = seeds.flatMap((seed) => [seed, roundSize + 1 - seed]);
  }
  return seeds.map((seed) => seed - 1);
}

// The seeding order for a bracket no standings precede — a single-elimination
// first phase (CONTEXT.md "Bracket"): the tournament's random seed decides it,
// through the same per-player random that breaks perfect standings ties
// (model/random.ts). The order matches what compareStandingRows produces for
// an all-zero field, and is fixed for the whole tournament by construction —
// a rewound first round re-pairs the identical bracket.
export function firstPhaseBracketSeedOrder(
  registrations: Doc<"tournamentRegistrations">[],
): Doc<"tournamentRegistrations">[] {
  return [...registrations].sort(
    (left, right) =>
      right.tiebreakRandom - left.tiebreakRandom ||
      (left._id as string).localeCompare(right._id as string),
  );
}

// Seeds occupy a fixed standard bracket: the smallest power of two that fits
// the field (CONTEXT.md "Bracket"). A field that doesn't fill it exactly
// leaves its lowest seats empty, and each empty seat's scheduled opponent —
// by construction the highest seeds — takes a first-round bye. Keeping
// matches in this seat order makes later rounds a simple adjacent-winner
// pairing without a reseed, preserving the halves of the bracket through the
// final.
export function buildSingleEliminationPairings(
  registrationsBySeed: Doc<"tournamentRegistrations">[],
): Pairing[] {
  const fieldSize = registrationsBySeed.length;
  if (fieldSize < 2) {
    throw new Error("Single elimination requires at least two seeded players");
  }
  const bracketSize = 2 ** Math.ceil(Math.log2(fieldSize));
  const bracket = standardBracketOrder(bracketSize).map((seedIndex) =>
    registrationsBySeed.at(seedIndex),
  );
  const pairings: Pairing[] = [];
  for (let index = 0; index < bracket.length; index += 2) {
    const one = bracket[index];
    const two = bracket[index + 1];
    if (!one) {
      // standardBracketOrder puts each pair's higher seed first, and the
      // smallest fitting bracket fills more than half its seats, so a pair's
      // first seat always holds a player.
      throw new Error("Bracket pair is missing its higher seed");
    }
    pairings.push(
      two
        ? { playerOne: one, playerTwo: two, isBye: false }
        : { playerOne: one, isBye: true },
    );
  }
  return pairings;
}

// Whether a drafted field plays its bracket by seat (MTR 10.4): one pod that
// fills a bracket exactly. Any other field uses the seeded bracket above,
// because its byes have to go somewhere and seats do not rank anyone.
export function draftSeatsFormBracket(seats: DraftSeat[]) {
  return (
    seats.length >= 2 &&
    seats.at(-1)?.podNumber === 1 &&
    Number.isInteger(Math.log2(seats.length))
  );
}

// The MTR 10.4 draft playoff: seat 1 plays seat 5, 2 plays 6, 3 plays 7 and 4
// plays 8, then the 1/5 winner meets the 3/7 winner and the 2/6 winner meets
// the 4/8 winner. Neighbours, who passed each other cards, meet last. An empty
// seat is a walkover for the player across from it.
export function buildDraftBracketPairings(
  seats: DraftSeat[],
  field: Doc<"tournamentRegistrations">[],
): Pairing[] {
  const entrants = new Map(field.map((player) => [player._id, player]));
  const half = seats.length / 2;
  let order = [0];
  while (order.length < half) {
    order = [
      ...order.map((pair) => pair * 2),
      ...order.map((pair) => pair * 2 + 1),
    ];
  }
  return order.flatMap((pair, index): Pairing[] => {
    const [playerOne, playerTwo] = [seats[pair], seats[pair + half]].flatMap(
      (seat) => entrants.get(seat.registrationId) ?? [],
    );
    if (!playerOne) return [];
    const bracketSeat = index + 1;
    return playerTwo
      ? [{ playerOne, playerTwo, isBye: false, bracketSeat }]
      : [{ playerOne, isBye: true, bracketSeat }];
  });
}

// Materializes a bracket round from an already-built pairing plan: the seeded
// first-round bracket, or the walkover-aware advancement plan from
// planSingleEliminationPairings (model/singleElimination.ts). A bye pairing
// is a walkover — the same awarded Bye a Swiss bye records. Each pairing's
// seat position (its own bracketSeat when the plan carries one, otherwise
// its place in the plan) is stamped onto its match, byes included, so the
// next round's pairing can read the seats back in bracket position — the
// table index can't supply it, since byes have no table.
export async function createSingleEliminationRoundWithPairings(
  ctx: MutationCtx,
  args: {
    tournament: Doc<"tournaments">;
    phase: Doc<"tournamentPhases">;
    roundNumber: number;
    roundName: string;
    startingTable: number;
    pairings: Pairing[];
  },
) {
  if (args.pairings.length === 0) {
    throw new Error("Single-elimination round requires at least one match");
  }
  const now = Date.now();
  const roundId = await ctx.db.insert("tournamentRounds", {
    tournamentId: args.tournament._id,
    tournamentPhaseId: args.phase._id,
    roundNumber: args.roundNumber,
    roundName: args.roundName,
    matchSlices: slicesFor(args.pairings.length),
    startingTable: args.startingTable,
    automaticTables: numbersAutomatically(args.tournament),
    roundStatus: "in_progress",
    pairingsPublishedAt: args.tournament.autoPublishPairings ? now : undefined,
    updatedAt: now,
  });

  const tables = planTables(args.pairings, args.startingTable);
  const tallies = new MatchTallies(roundId);
  for (const [seatIndex, pairing] of args.pairings.entries()) {
    if (pairing.isBye || !pairing.playerTwo) {
      await materializeAwardedByeMatch(ctx, {
        tournament: args.tournament,
        phase: args.phase,
        roundId,
        registration: pairing.playerOne,
        bracketSeat: pairing.bracketSeat ?? seatIndex + 1,
        slice: sliceAt(seatIndex),
        tallies,
        now,
      });
      continue;
    }
    await insertPairedMatch(ctx, {
      tournament: args.tournament,
      phase: args.phase,
      roundId,
      playerOne: pairing.playerOne,
      playerTwo: pairing.playerTwo,
      tableNumber: tables[seatIndex]!,
      bracketSeat: pairing.bracketSeat ?? seatIndex + 1,
      slice: sliceAt(seatIndex),
      tallies,
      now,
    });
  }
  await tallies.apply(ctx);
  return roundId;
}

// Inserts one contested match and its two pairing rows — the shared write for
// Swiss and bracket rounds, and for organizer manual pairings
// (model/manualPairing.ts). Byes never reach here (materializeAwardedByeMatch
// owns awarded results).
export async function insertPairedMatch(
  ctx: MutationCtx,
  args: {
    tournament: Doc<"tournaments">;
    phase: Doc<"tournamentPhases">;
    roundId: Id<"tournamentRounds">;
    playerOne: Doc<"tournamentRegistrations">;
    playerTwo: Doc<"tournamentRegistrations">;
    tableNumber: number;
    // The pairing's seat position in a bracket round; absent for Swiss.
    bracketSeat?: number;
    slice: number;
    tallies: MatchTallies;
    now: number;
  },
) {
  const matchId = await ctx.db.insert("tournamentMatches", {
    slice: args.slice,
    tournamentId: args.tournament._id,
    tournamentPhaseId: args.phase._id,
    tournamentRoundId: args.roundId,
    tableNumber: args.tableNumber,
    bracketSeat: args.bracketSeat,
    matchStatus: "upcoming",
    updatedAt: args.now,
  });
  args.tallies.change(matchId, null, { matchStatus: "upcoming" });
  args.tallies.seat(args.slice, [args.playerOne._id, args.playerTwo._id]);
  await ctx.db.insert("tournamentMatchPlayers", {
    tournamentRoundId: args.roundId,
    tournamentMatchId: matchId,
    playerId: args.playerOne._id,
    playerName: args.playerOne.playerName,
    opponentPlayerId: args.playerTwo._id,
    isBye: false,
    updatedAt: args.now,
  });
  await ctx.db.insert("tournamentMatchPlayers", {
    tournamentRoundId: args.roundId,
    tournamentMatchId: matchId,
    playerId: args.playerTwo._id,
    playerName: args.playerTwo.playerName,
    opponentPlayerId: args.playerOne._id,
    isBye: false,
    updatedAt: args.now,
  });
  return matchId;
}

export async function createRoundWithPairings(
  ctx: MutationCtx,
  args: {
    tournament: Doc<"tournaments">;
    // The phase's phaseTotalRounds must already be resolved (non-null).
    phase: Doc<"tournamentPhases">;
    // Global across the tournament (Magic-style): a later phase continues
    // the numbering.
    roundNumber: number;
    startingTable: number;
    registrations: Doc<"tournamentRegistrations">[];
    previousRoundId?: Id<"tournamentRounds">;
  },
) {
  // Whether this is the phase's configured final round (which optionally
  // power-pairs), derived here from the new round's position within the
  // phase so every caller gets the same answer. Computed before the insert
  // so the phase's first existing round is still the true first round.
  const phaseTotalRounds = requireResolvedPhaseTotalRounds(args.phase);
  const roundInPhase = await roundNumberInPhase(ctx, {
    tournamentPhaseId: args.phase._id,
    roundNumber: args.roundNumber,
  });
  const finalRound = roundInPhase >= phaseTotalRounds;

  const now = Date.now();
  const phases = await phasesInOrder(ctx, args.tournament._id);
  const drafted = podDraft(phases, args.phase);
  const beforeDraftId = phases.find(
    ({ phaseOrder }) => drafted && phaseOrder === drafted.phaseOrder - 1,
  )?.phaseCurrentRound;
  const beforeDraft = beforeDraftId
    ? await ctx.db.get("tournamentRounds", beforeDraftId)
    : null;
  const ranked = await rankedRegistrationsForPairing(ctx, {
    registrations: args.registrations,
    previousRoundId: args.previousRoundId,
    sinceRoundId: beforeDraft?._id,
  });
  const options = {
    seed: args.tournament.seed,
    roundNumber: args.roundNumber,
    finalRound,
    powerPairFinalRound: powerPairsFinalRound(args.tournament, args.phase),
  };
  const pairings = drafted
    ? buildPodPairings(ranked, await draftSeats(ctx, drafted), {
        ...options,
        roundInDraft: args.roundNumber - (beforeDraft?.roundNumber ?? 0),
      })
    : buildSwissPairings(ranked, options);

  const roundId = await ctx.db.insert("tournamentRounds", {
    tournamentId: args.tournament._id,
    tournamentPhaseId: args.phase._id,
    roundNumber: args.roundNumber,
    roundName: `Round ${args.roundNumber}`,
    nextManualTable:
      Math.floor(args.registrations.length / 2) + args.startingTable,
    startingTable: args.startingTable,
    automaticTables: numbersAutomatically(args.tournament),
    matchSlices: slicesFor(pairings.length),
    roundStatus: "in_progress",
    pairingsPublishedAt: args.tournament.autoPublishPairings ? now : undefined,
    updatedAt: now,
  });
  const tables = planTables(pairings, args.startingTable);
  const tallies = new MatchTallies(roundId);
  for (const [seatIndex, pairing] of pairings.entries()) {
    if (pairing.isBye) {
      await materializeAwardedByeMatch(ctx, {
        tournament: args.tournament,
        phase: args.phase,
        roundId,
        registration: pairing.playerOne,
        slice: sliceAt(seatIndex),
        tallies,
        now,
      });
      continue;
    }
    if (!pairing.playerTwo) {
      continue;
    }
    await insertPairedMatch(ctx, {
      tournament: args.tournament,
      phase: args.phase,
      roundId,
      playerOne: pairing.playerOne,
      playerTwo: pairing.playerTwo,
      tableNumber: tables[seatIndex]!,
      slice: sliceAt(seatIndex),
      tallies,
      now,
    });
  }
  await tallies.apply(ctx);

  return roundId;
}

async function standingsAfter(ctx: QueryCtx, roundId: Id<"tournamentRounds">) {
  const round = await requireRound(ctx, roundId);
  const rows = await standingsInRankOrder(ctx, round);
  return {
    standings: new Map(rows.map((row) => [row.playerId, row])),
    histories: await standingsHistory(ctx, round),
  };
}

export async function rankedRegistrationsForPairing(
  ctx: QueryCtx,
  args: {
    registrations: Doc<"tournamentRegistrations">[];
    previousRoundId?: Id<"tournamentRounds">;
    // Count records and opponents only from after this round. A later draft
    // is a pod of its own: its winners play its winners whatever they did
    // before it, and rematches from earlier phases are allowed.
    sinceRoundId?: Id<"tournamentRounds">;
  },
): Promise<RankedRegistration[]> {
  if (!args.previousRoundId) {
    return [...args.registrations]
      .map((registration) => ({
        registration,
        matchPoints: 0,
        opponentMatchWinPct: 0,
        gameWinPct: 0,
        opponentGameWinPct: 0,
        tiebreakRandom: registration.tiebreakRandom,
        tiebreakId: registration._id as string,
        opponentIds: new Set<Id<"tournamentRegistrations">>(),
        byeCount: 0,
      }))
      .sort(compareStandingRows);
  }

  const previous = await standingsAfter(ctx, args.previousRoundId);
  const before = args.sinceRoundId
    ? await standingsAfter(ctx, args.sinceRoundId)
    : undefined;

  const ranked: RankedRegistration[] = [];
  for (const registration of args.registrations) {
    const standing = previous.standings.get(registration._id);
    const earlier = before?.standings.get(registration._id);
    const played = previous.histories.get(registration._id);
    const history = played
      ? {
          // One entry per round in play order, so earlier rounds lead.
          opponentIds: new Set(
            played.opponentIds.slice(
              before?.histories.get(registration._id)?.opponentIds.length ?? 0,
            ),
          ),
          byeCount: played.byeCount,
        }
      : await playerPairingHistory(ctx, registration);

    ranked.push({
      registration,
      standingRank: standing?.rank,
      matchPoints: (standing?.matchPoints ?? 0) - (earlier?.matchPoints ?? 0),
      opponentMatchWinPct: standing?.opponentMatchWinPct ?? 0,
      gameWinPct: standing?.gameWinPct ?? 0,
      opponentGameWinPct: standing?.opponentGameWinPct ?? 0,
      tiebreakRandom: registration.tiebreakRandom,
      tiebreakId: registration._id as string,
      ...history,
    });
  }

  ranked.sort(comparePairingRank);
  if (args.sinceRoundId === undefined) return ranked;
  // Rank on the points that count here, then on the overall standings.
  return ranked
    .sort((left, right) => right.matchPoints - left.matchPoints)
    .map((player, index) => ({ ...player, standingRank: index + 1 }));
}

// Preserve the exact standings order through bye selection and power pairing.
// Re-sorting by display percentages could turn a small difference into a tie.
// Players without a previous standing start below the ranked field.
function comparePairingRank(
  left: RankedRegistration,
  right: RankedRegistration,
) {
  return (
    (left.standingRank ?? Infinity) - (right.standingRank ?? Infinity) ||
    compareStandingRows(left, right)
  );
}

// A drafted phase pairs each pod on its own: players in a pod play only each
// other (MTR 7.6). Pods stay in order, which gives each one a run of
// neighbouring tables.
export function buildPodPairings(
  rankedRegistrations: RankedRegistration[],
  seats: DraftSeat[],
  { roundInDraft, ...options }: PairingOptions & { roundInDraft: number },
): Pairing[] {
  const seatOf = new Map<Id<"tournamentRegistrations">, number>();
  const podOf = new Map<Id<"tournamentRegistrations">, number>();
  const pods = new Map<
    number,
    { podSize: number; players: RankedRegistration[] }
  >();
  for (const { registrationId, podNumber, seatNumber } of seats) {
    seatOf.set(registrationId, seatNumber);
    podOf.set(registrationId, podNumber);
    const pod = pods.get(podNumber);
    if (pod) pod.podSize += 1;
    else pods.set(podNumber, { podSize: 1, players: [] });
  }
  // One pass keeps each pod's players in ranked order.
  for (const player of rankedRegistrations) {
    const podNumber = podOf.get(player.registration._id);
    if (podNumber !== undefined) pods.get(podNumber)!.players.push(player);
  }
  return [...pods.values()].flatMap(({ podSize, players }) =>
    buildSwissPairings(players, {
      ...options,
      draft: { roundInDraft, podSize, seatOf },
    }),
  );
}

export function buildSwissPairings(
  rankedRegistrations: RankedRegistration[],
  options: PairingOptions,
): Pairing[] {
  // Standings order is used for the bye choice (our rule — the MTR is silent
  // on bye assignment; see CONTEXT.md "Bye"), then handed to orderForPairing
  // for the within-bracket shuffle.
  const standingsSorted = [...rankedRegistrations].sort(comparePairingRank);
  const pairings: Pairing[] = [];

  if (standingsSorted.length % 2 === 1) {
    let byeIndex = standingsSorted.length - 1;
    for (let index = standingsSorted.length - 1; index >= 0; index -= 1) {
      if (standingsSorted[index].byeCount === 0) {
        byeIndex = index;
        break;
      }
    }
    const bye = standingsSorted.splice(byeIndex, 1)[0];
    pairings.push({ playerOne: bye.registration, isBye: true });
  }

  // A pod's first round pairs across the table (seat 1 plays seat 5 in a pod
  // of eight), so nobody starts against a neighbour they passed cards to. It
  // counts only the players still in, so an empty seat shifts who is across.
  if (options.draft?.roundInDraft === 1) {
    const { seatOf } = options.draft;
    const seated = standingsSorted.sort(
      (left, right) =>
        seatOf.get(left.registration._id)! -
        seatOf.get(right.registration._id)!,
    );
    const half = seated.length / 2;
    for (const [index, { registration }] of seated.slice(0, half).entries()) {
      pairings.push({
        playerOne: registration,
        playerTwo: seated[index + half].registration,
        isBye: false,
      });
    }
    return pairings;
  }

  const ordered = orderForPairing(standingsSorted, options);
  for (const match of matchPairings(ordered)) {
    pairings.push({
      playerOne: match.playerOne.registration,
      playerTwo: match.playerTwo.registration,
      isBye: false,
    });
  }

  return pairings;
}

type RankedMatch = {
  playerOne: RankedRegistration;
  playerTwo: RankedRegistration;
};

// Groups players into match-point brackets (highest first). Regular rounds
// randomize within each bracket (seeded, so reproducible); the final round
// optionally power-pairs by ordering each bracket on tiebreakers. Concatenating
// brackets highest-first lets the matcher float leftover players down naturally.
function orderForPairing(
  players: RankedRegistration[],
  options: PairingOptions,
): RankedRegistration[] {
  const brackets = new Map<number, RankedRegistration[]>();
  for (const player of players) {
    const group = brackets.get(player.matchPoints) ?? [];
    group.push(player);
    brackets.set(player.matchPoints, group);
  }

  const ordered: RankedRegistration[] = [];
  for (const points of [...brackets.keys()].sort((a, b) => b - a)) {
    const group = brackets.get(points) ?? [];
    if (options.draft?.roundInDraft === 2) {
      // Second round: the 1/5 winner meets the 3/7 winner and 2/6 meets 4/8,
      // as in MTR 10.4. Pods of other sizes, and pods with an empty seat,
      // follow the same order, where neighbours can still meet.
      const { seatOf, podSize } = options.draft;
      const table = (player: RankedRegistration) =>
        (seatOf.get(player.registration._id)! - 1) % Math.ceil(podSize / 2);
      group.sort(
        (left, right) =>
          (table(left) % 2) - (table(right) % 2) || table(left) - table(right),
      );
    } else if (options.finalRound && options.powerPairFinalRound) {
      group.sort(comparePairingRank);
    } else {
      seededShuffle(
        group,
        createSeededRandom(
          pairingSeed(options.seed, options.roundNumber, points),
        ),
      );
    }
    ordered.push(...group);
  }
  return ordered;
}

// Maximize the number of fresh edges. Every two vertices left unmatched
// must have played each other (otherwise we could add that edge). Pairing
// them in order therefore achieves the minimum possible number of repeats.
function matchPairings(players: RankedRegistration[]): RankedMatch[] {
  const n = players.length;
  const mate = new Int32Array(n).fill(-1);
  const fresh = (i: number, j: number) =>
    !players[i].opponentIds.has(players[j].registration._id) &&
    !players[j].opponentIds.has(players[i].registration._id);

  // Seed with the first available opponent in bracket order. A perfect
  // greedy matching already proves optimality, including in large fields.
  for (let i = 0; i < n; i++) {
    if (mate[i] !== -1) continue;
    for (let j = i + 1; j < n; j++) {
      if (mate[j] === -1 && fresh(i, j)) {
        mate[i] = j;
        mate[j] = i;
        break;
      }
    }
  }
  for (let i = 0; i < n; i++) {
    if (mate[i] === -1) augment(mate, i, fresh);
  }

  const matches: RankedMatch[] = [];
  let leftover = -1;
  for (let i = 0; i < n; i++) {
    if (mate[i] === -1) {
      if (leftover === -1) {
        leftover = i;
        continue;
      }
      mate[leftover] = i;
      mate[i] = leftover;
      leftover = -1;
    }
  }
  for (let i = 0; i < n; i++) {
    const opponent = mate[i];
    if (opponent < i) continue;
    // An augmenting path can float a player farther than needed. In
    // bracket order, try the first closer opponent whose partner can
    // take ours. Never disturb a higher table or introduce a repeat.
    // With i < j < opponent this cannot increase the total points gap.
    for (let j = i + 1; j < opponent; j++) {
      const other = mate[j];
      if (other < i || !fresh(i, j) || !fresh(opponent, other)) continue;
      mate[i] = j;
      mate[j] = i;
      mate[opponent] = other;
      mate[other] = opponent;
      break;
    }
    matches.push({ playerOne: players[i], playerTwo: players[mate[i]] });
  }
  return matches;
}

// Edmonds' alternating-tree search in a general graph. Only even-depth
// vertices enter the queue. Contracting odd cycles (blossoms) lets the
// search leave through any vertex of the cycle. Parent links are redirected
// as we contract so the final flip also expands nested blossoms.
// O(n^3) worst case across roots, O(n) space with implicit adjacency.
function augment(
  mate: Int32Array,
  root: number,
  fresh: (i: number, j: number) => boolean,
) {
  const n = mate.length;
  // A short alternating path usually suffices in dense Swiss fields.
  // Try the lowest-ranked pair first and avoid contracting an entire
  // field of triangles just to fix the last table.
  for (let end = n - 1; end >= 0; end--) {
    if (mate[end] !== -1 || end === root) continue;
    for (let b = n - 1; b >= 0; b--) {
      const a = mate[b];
      if (a === -1 || !fresh(root, a) || !fresh(end, b)) continue;
      mate[root] = a;
      mate[a] = root;
      mate[end] = b;
      mate[b] = end;
      return;
    }
  }
  const base = Int32Array.from({ length: n }, (_, i) => i);
  const parent = new Int32Array(n).fill(-1);
  const even = new Uint8Array(n);
  const queue = [root];
  even[root] = 1;
  // Scratch marks, cleared for each contraction.
  const ancestors = new Uint8Array(n);
  const cycle = new Uint8Array(n);

  function commonBase(a: number, b: number) {
    ancestors.fill(0);
    for (let v = base[a]; ; v = base[parent[mate[v]]]) {
      ancestors[v] = 1;
      if (v === root) break;
    }
    let v = base[b];
    while (!ancestors[v]) v = base[parent[mate[v]]];
    return v;
  }

  function contract(a: number, b: number) {
    const join = commonBase(a, b);
    cycle.fill(0);
    function markPath(v: number, child: number) {
      while (base[v] !== join) {
        cycle[base[v]] = cycle[base[mate[v]]] = 1;
        parent[v] = child;
        child = mate[v];
        v = parent[child];
      }
    }
    markPath(a, b);
    markPath(b, a);
    for (let i = 0; i < n; i++) {
      if (!cycle[base[i]]) continue;
      base[i] = join;
      if (!even[i]) {
        even[i] = 1;
        queue.push(i);
      }
    }
  }

  for (let head = 0; head < queue.length; head++) {
    const v = queue[head];
    // Try to disturb the lowest-ranked pairs first. Look for a free
    // endpoint before spending work on any further blossom contractions.
    for (let u = n - 1; u >= 0; u--) {
      if (mate[u] !== -1 || u === root || !fresh(v, u)) continue;
      parent[u] = v;
      while (u !== -1) {
        const previous = parent[u];
        const next = mate[previous];
        mate[previous] = u;
        mate[u] = previous;
        u = next;
      }
      return;
    }
    for (let u = n - 1; u >= 0; u--) {
      if (base[u] === base[v] || mate[v] === u || !fresh(v, u)) continue;
      if (even[u]) {
        contract(v, u);
      } else if (parent[u] === -1) {
        parent[u] = v;
        even[mate[u]] = 1;
        queue.push(mate[u]);
      }
    }
  }
}

// Fallback for registrations the previous round's standings have no row for.
// Reads the player's whole tournament history: records and rematch avoidance
// carry across Swiss phases, and rows are bounded by the round cap times the
// phase cap (MAX_MATCHES_PER_PLAYER).
async function playerPairingHistory(
  ctx: QueryCtx,
  registration: Doc<"tournamentRegistrations">,
) {
  const rows = await playerSeatHistory(
    ctx,
    registration.tournamentId,
    registration._id,
  );

  const opponentIds = new Set<Id<"tournamentRegistrations">>();
  let byeCount = 0;
  for (const { playerRow: row } of rows) {
    if (row.isBye) byeCount++;
    if (row.opponentPlayerId) {
      opponentIds.add(row.opponentPlayerId);
    }
  }

  return {
    opponentIds,
    byeCount,
  };
}
