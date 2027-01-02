// The queries each web page holds while a round is on, recorded from the real
// pages in the layout harness on 2027-01-02. Record them again when a page
// gains or loses a live query, or the fan-out numbers will be too low.

export const MATCHES = "tournaments/publicResults:getPublicMatches";
export const STANDINGS = "tournaments/publicResults:getPublicStandings";
export const EVENT = "tournaments/lifecycle:getPublicTournament";
export const MY_MATCH = "tournaments/player:getMyCurrentMatch";
export const MY_PLACE = "tournaments/player:getMyStanding";
export const BOARD = "tournaments/rounds:getPairingsBoard";
export const SHEET = "tournaments/rounds:listRoundPairings";
export const UNPAIRED = "tournaments/rounds:listUnpairedPlayers";

const signedIn = [
  ["users:hasUnclaimedGuest", {}],
  ["users:needsPlayerNames", {}],
  ["tournaments/player:getMyAlerts", { observation: 1 }],
];

// Player View on a wide screen, where the side panels are open too. Test events
// do not collect decklists. An event that does adds getMyDecklistStatus.
export const playerView = ({ tournamentId, publicCode }) => [
  ...signedIn,
  [EVENT, { publicCode }],
  ["tournaments/registrations:getMyRegistration", { tournamentId }],
  [MY_MATCH, { tournamentId, observation: 1 }],
  ["tournaments/player:getMyMatchHistory", { tournamentId }],
  ["push:settings", { ownerId: tournamentId }],
  [STANDINGS, { publicCode }],
  [MY_PLACE, { tournamentId }],
];

// The event page's Matches tab, signed out.
export const eventPage = ({ publicCode }) => [
  [EVENT, { publicCode }],
  [MATCHES, { publicCode }],
];

// The organizer's Pairings page. It drops UNPAIRED once the round is published.
export const pairingsPage = ({ tournamentId, publicCode, roundId }) => [
  ...signedIn,
  ["organizations:listMine", {}],
  ["organizations:listSuspended", {}],
  ["tournaments/lifecycle:getManagedTournament", { publicCode }],
  ["tournaments/registrations:getPendingReviewCount", { tournamentId }],
  [BOARD, { tournamentId }],
  [SHEET, { roundId }],
  ["tournaments/rounds:listRoundPlayerLabels", { tournamentId }],
  ["tournaments/registrations:roundFavorites", { roundId }],
  [UNPAIRED, { roundId }],
];

// How many watchers hold each query.
export function holders(watchers) {
  const counts = {};
  for (const { queries } of watchers)
    for (const [name] of queries) counts[name] = (counts[name] ?? 0) + 1;
  return counts;
}
