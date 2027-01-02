// A round loads in slices. This puts their matches back in the order the whole
// round has: byes, which have no table, and then by table.
export function inTableOrder<TRow>(
  rows: Array<TRow>,
  matchOf: (row: TRow) => { tableNumber?: number | null },
): Array<TRow> {
  const table = (row: TRow) => matchOf(row).tableNumber ?? 0
  return [...rows].sort((a, b) => table(a) - table(b))
}
