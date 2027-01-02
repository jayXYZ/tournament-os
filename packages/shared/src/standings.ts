// How many ranks of a round's standings staff load, and re-read, together.
export const STANDINGS_PER_CHUNK = 256;

// A standings table is the same for every viewer. The viewer's own place comes
// from a separate read, so the two can briefly describe different moments.
// Both carry the version of the table's order. Mark a row only when they
// agree: under one version a place always belongs to the same player.
// Never match on the name, since two players can share one.
export function markOwnRow<
  Row extends { rank: number },
  Rest extends { version: string },
>(
  table: (Rest & { rows: Row[] }) | null,
  own: { version: string; rank: number } | null,
) {
  if (table === null) return null;
  const mine = own?.version === table.version ? own.rank : null;
  const { rows, ...rest } = table;
  return {
    ...rest,
    rows: rows.map((row) => ({ ...row, isMe: row.rank === mine })),
  };
}
