// Results entered together, one per desk.
export const DESKS = 8;

// The two seats of a table, the winner first. The round lists seats in the order
// of their random IDs, so names decide, and a seed gives the same standings in
// any database.
export const winnerFirst = (row) =>
  row.players.toSorted((a, b) => (a.playerName < b.playerName ? -1 : 1));

// Which tables the scoring burst enters, and when. A watched player's table
// goes first on its own. The burst then runs in groups of `DESKS`, and only
// its last group is timed, so that group gets the watched tables. Every other
// group uses unwatched tables until they run out.
export function planBurst(sheet, watched, results) {
  if (!Number.isInteger(results) || results < DESKS || results % DESKS)
    throw Error("Enter results in groups of " + DESKS);
  // One table is scored first, and one stays open for the bulk step.
  if (results + 2 > sheet.length) throw Error("Too few tables to score");
  const isWatched = (row) =>
    row.players.some(({ playerId }) => watched.has(playerId));
  const [first, ...mine] = sheet.filter(isWatched);
  if (!mine.length) throw Error("Watch players at two or more tables");
  const wave = mine.splice(0, DESKS);
  const rest = [...sheet.filter((row) => !isWatched(row)), ...mine];
  const filler = rest.splice(0, results - wave.length);
  return {
    first,
    burst: [...filler, ...wave],
    // The timed watched tables, and those still open after the burst.
    wave,
    open: rest.filter(isWatched),
  };
}
