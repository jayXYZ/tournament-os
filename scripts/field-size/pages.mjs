// Synthetic answers and timing arithmetic for the large-field page probe
// (apps/web/e2e-layout/field-speed.mjs). Nothing here needs a browser.

// Event Timing reports no interaction shorter than this, in milliseconds.
export const FLOOR = 16;

// Names sort and search the same way in every run. The number is unique, and
// every name matches until the number is typed.
export const playerName = (i) =>
  "Casey Player " + String(i + 1).padStart(4, "0");

// Query answers for one round, keyed like the layout fixtures. Every other
// match has a result, so both kinds of row are on the page.
export function fieldAnswers(players) {
  if (!Number.isInteger(players) || players < 2 || players % 2)
    throw Error("The field needs an even number of players");
  const round = {
    _id: "r2",
    roundId: "r2",
    tournamentPhaseId: "phase",
    roundNumber: 2,
    roundName: "Round 2",
    roundStatus: "in_progress",
    pairingsPublishedAt: 1,
  };
  const phase = {
    phaseId: "phase",
    phaseName: "Swiss",
    phaseOrder: 1,
    phaseType: "swiss",
    bestOf: 3,
  };
  const matches = Array.from({ length: players / 2 }, (_, table) => {
    const played = table % 2 === 0;
    return {
      match: {
        _id: "match" + table,
        matchId: "match" + table,
        tableNumber: table + 1,
        matchStatus: played ? "completed" : "upcoming",
        resultKind: played ? "played" : null,
        playerReported: false,
        bestOf: 3,
      },
      players: [0, 1].map((side) => ({
        name: playerName(table * 2 + side),
        playerName: playerName(table * 2 + side),
        playerId: "reg" + (table * 2 + side),
        registrationId: "reg" + (table * 2 + side),
        isBye: false,
        gameWins: played ? 2 - side * 2 : null,
        gameLosses: played ? side * 2 : null,
        gameDraws: played ? 0 : null,
      })),
    };
  });
  const rows = Array.from({ length: players }, (_, i) => ({
    rank: i + 1,
    playerId: "reg" + i,
    name: playerName(i),
    matchPoints: i < players / 2 ? 3 : 0,
    matchWins: i < players / 2 ? 1 : 0,
    matchLosses: i < players / 2 ? 0 : 1,
    matchDraws: 0,
    opponentMatchWinPct: 0.5,
    gameWinPct: 0.5,
    opponentGameWinPct: 0.5,
  }));
  return {
    "tournaments/publicResults:getPublicMatches": {
      phases: [{ ...phase, rounds: [round] }],
      round: { ...round, ...phase },
      matches: matches.map(({ match, players }) => ({ ...match, players })),
    },
    "tournaments/publicResults:getPublicStandings": {
      standings: { roundNumber: 1, roundName: "Round 1", version: "1.0", rows },
    },
    "tournaments/rounds:listRoundPairings": matches,
    "tournaments/rounds:listRoundStandings": rows.map((standing) => ({
      standing,
      playerName: standing.name,
      registrationStatus: "active",
    })),
  };
}

// One duration per key or click. A press raises several events that share an
// interactionId, and its latency is the longest of them, as in INP. Presses
// the browser left out were faster than it reports, so they count as FLOOR.
export function latencies(events, presses) {
  const longest = new Map();
  for (const { interactionId, duration } of events) {
    if (!interactionId) continue;
    longest.set(
      interactionId,
      Math.max(longest.get(interactionId) ?? 0, duration),
    );
  }
  if (longest.size > presses)
    throw Error(`${longest.size} interactions for ${presses} presses`);
  return [
    ...longest.values(),
    ...Array(presses - longest.size).fill(FLOOR),
  ].toSorted((a, b) => a - b);
}

export function median(values) {
  if (!values.length) throw Error("No samples");
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}
