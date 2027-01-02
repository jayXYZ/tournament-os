import { getFunctionName } from "convex/server";
import { useMemo } from "react";

// Synthetic answers for the full field. Only the data seams are replaced.
// Each result keeps its identity between renders, as a Convex query does.
const size = () => window.size;
// Player 8 is wider than a phone, with nowhere to break.
const name = (i) =>
  `Player ${i + 1}${i % 7 ? "" : " " + "Surname".repeat(i === 7 ? 14 : 6)}`;
const player = (i) => ({
  registrationId: `r${i + 1}`,
  playerName: name(i),
  registrationStatus: i % 50 === 49 ? "dropped" : "active",
});
const field = (each) => Array.from({ length: size() }, (_, i) => each(i));
const standings = () => ({
  roundName: "Round 1",
  rows: field((i) => ({
    rank: i + 1,
    name: name(i),
    playoffStatus: "not_started",
    matchWins: 1,
    matchLosses: 0,
    matchDraws: 0,
    matchPoints: 3,
    opponentMatchWinPct: 0.5,
    gameWinPct: 0.5,
    opponentGameWinPct: 0.5,
  })),
});
const matches = ({ slice }) => {
  const count = size() / 2;
  const first = slice * 64;
  const round = {
    roundId: "r1",
    roundName: "Round 1",
    roundStatus: "active",
    slices: Math.ceil(count / 64),
  };
  return {
    phases: [{ phaseName: "Swiss", rounds: [round] }],
    round,
    matches: Array.from({ length: count }, (_, i) => ({
      matchId: `m${i + 1}`,
      tableNumber: i + 1,
      // Player 8 has won, so the result repeats the long name.
      matchStatus: i === 3 ? "completed" : "upcoming",
      resultKind: "played",
      playerReported: true,
      players: [
        { name: name(i * 2), gameWins: 0, gameDraws: 0 },
        { name: name(i * 2 + 1), gameWins: 2, gameDraws: 0 },
      ],
    })).slice(first, first + 64),
  };
};
const answers = {
  "tournaments/publicResults:getPublicStandings": () => ({
    standings: standings(),
  }),
  "tournaments/publicResults:getPublicMatches": matches,
  "tournaments/playerMeeting:listPlayerMeetingSeats": () => ({
    seats: field((i) => ({
      ...player(i),
      _id: `s${i + 1}`,
      tableNumber: Math.floor(i / 2) + 1,
    })),
  }),
  "tournaments/draft:listDraftSeats": () => ({
    seats: field((i) => ({
      ...player(i),
      _id: `s${i + 1}`,
      podNumber: Math.floor(i / 8) + 1,
      seatNumber: (i % 8) + 1,
    })),
  }),
  "tournaments/publicResults:listPublicDecklists": ({ search }) =>
    field((i) => ({ code: `c${i + 1}`, name: name(i) })).filter((p) =>
      p.name.includes(search),
    ),
  "tournaments/decklists:listMissingDecklists": () => field(player),
  "tournaments/registrations:getRegistrationDetail": () => undefined,
  "tournaments/decklists:getDecklistForRegistration": () => undefined,
  "cardCatalog:latest": () => null,
};

const cache = new Map();
function answer(query, args) {
  if (args === "skip") return undefined;
  const fn = getFunctionName(query);
  const key = `${fn} ${JSON.stringify(args)} ${window.size}`;
  if (!cache.has(key)) {
    if (!answers[fn]) throw new Error(`Unexpected query ${fn}`);
    cache.set(key, answers[fn](args));
  }
  return cache.get(key);
}

const nothing = () => {};
export const ConvexProviderWithAuth = nothing;
export const useConvexConnectionState = nothing;
export const useQuery = answer;
export const useQueries = (queries) =>
  useMemo(
    () =>
      Object.fromEntries(
        Object.entries(queries).map(([key, { query, args }]) => [
          key,
          answer(query, args),
        ]),
      ),
    [queries],
  );
export const useQuery_experimental = () => ({ status: "pending" });
export const useMutation = () => () => {
  throw new Error("Reading a list must not write");
};
export const useAction = useMutation;
export const useConvex = nothing;
export const useConvexAuth = () => ({ isAuthenticated: true });
let flagged;
export function usePaginatedQuery(_query, args) {
  if (args === "skip") return { results: [], status: "LoadingFirstPage" };
  if (flagged?.length !== size())
    flagged = field((i) => ({
      ...player(i),
      status: "illegal",
      acceptedStatus: i % 3 ? "legal" : "illegal",
    }));
  return { results: flagged, status: "Exhausted", loadMore: nothing };
}
