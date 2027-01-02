// Only the data seams are synthetic. Use the same display helpers as the app.
export * from "../../packages/tournament-core/src/format";
export { mutationErrorMessage } from "../../packages/tournament-core/src/mutation-error";
export * from "../../packages/tournament-core/src/use-settled-query";
import { getFunctionName } from "convex/server";

function standings(playerView) {
  return {
    roundName: `Round ${window.roundNumber}`,
    roundNumber: window.roundNumber,
    rows: Array.from({ length: window.size }, (_, i) => ({
      rank: i + 1,
      name:
        i === 1
          ? "LongName".repeat(8)
          : i === window.size - 1
            ? `Player ${i + 1} ${"Surname".repeat(7)}`
            : `Player ${i + 1}`,
      isMe: playerView && i === window.size - 1,
      playoffStatus:
        i === 1
          ? "active"
          : window.roundNumber === 2 && i >= 8
            ? "eliminated"
            : "not_started",
      matchWins: 0,
      matchLosses: 0,
      matchDraws: window.roundNumber,
      matchPoints: window.roundNumber,
      opponentMatchWinPct: 0.5,
      gameWinPct: window.roundNumber === 1 ? 0.5 : 0.625,
      opponentGameWinPct: 0.5,
    })),
  };
}

export function useLatestStandings() {
  return standings(true);
}

export function useQuery(query) {
  switch (getFunctionName(query)) {
    case "tournaments/rounds:previewStandings":
      return {
        ...standings(false),
        final: true,
        token: "review",
        unranked: Array.from({ length: 24 }, (_, i) => ({
          name: `Unranked ${i + 1}`,
          matchWins: 1,
          matchLosses: 1,
          matchDraws: 0,
          matchPoints: 3,
        })),
      };
    case "tournaments/publicResults:getPublicStandings":
      return { standings: standings(false) };
    case "tournaments/publicResults:getPublicMatches": {
      const round = { roundId: "r1", roundName: "Round 1", slices: 1 };
      return {
        phases: [{ rounds: [round] }],
        round,
        matches: ["Ada", "Brook"].map((name) => ({
          matchId: name,
          players: [{ name }, { name: "Opponent" }],
        })),
      };
    }
    default:
      throw new Error("Unexpected query");
  }
}

export function useQueries(queries) {
  return Object.fromEntries(
    Object.entries(queries).map(([key, { query }]) => [key, useQuery(query)]),
  );
}

export function useMutation() {
  return () => {
    throw new Error("Keyboard navigation must not release standings");
  };
}
