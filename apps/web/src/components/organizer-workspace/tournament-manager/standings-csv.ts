import type { FunctionReturnType } from 'convex/server'
import type { api } from '@paper-pairings/backend/convex/_generated/api'

export type Snapshot = NonNullable<
  FunctionReturnType<typeof api.tournaments.rounds.getStandingsCsv>
>

const header =
  'event,phase,round,scope,rank,player,match_wins,match_losses,match_draws,match_points,omw_pct,gw_pct,ogw_pct'

function text(value: string) {
  // Quoting alone doesn't prevent spreadsheet formula evaluation. Check
  // past spaces, tabs, line breaks, invisible marks and other controls.
  // Decompose for detection only. Recomposition can hide a leading '='
  // when it combines with a slash into '≠'.
  const formula =
    /^[\s\p{Cc}\p{Cf}\p{M}\p{Default_Ignorable_Code_Point}\u2800]*[=+@-]/u
  const prefix = formula.test(value.normalize('NFKD')) ? "'" : ''
  return `"${prefix}${value.replaceAll('"', '""')}"`
}

function slug(label: string, fallback: string) {
  return (
    label
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 48)
      .replace(/^-|-$/g, '') || fallback
  )
}

export function standingsFile({
  event,
  phase,
  round,
  scope,
  count,
  rows,
}: Snapshot) {
  if (!rows?.length || rows.length !== count)
    throw new Error('Incomplete standings')
  const prefix = [text(event), text(phase), round, text(scope)]
  const records = rows.map((row) =>
    [
      ...prefix,
      row.rank,
      text(row.player),
      row.matchWins,
      row.matchLosses,
      row.matchDraws,
      row.matchPoints,
      (row.opponentMatchWinPct * 100).toFixed(4),
      (row.gameWinPct * 100).toFixed(4),
      (row.opponentGameWinPct * 100).toFixed(4),
    ].join(','),
  )
  return {
    name: `${slug(event, 'event')}-${slug(phase, 'phase')}-round-${round}-${scope}.csv`,
    csv: [header, ...records, ''].join('\r\n'),
  }
}

export function downloadStandings(data: Snapshot) {
  const { name, csv } = standingsFile(data)
  const link = document.createElement('a')
  link.download = name
  const url = URL.createObjectURL(
    new Blob([csv], { type: 'text/csv;charset=utf-8' }),
  )
  try {
    link.href = url
    document.body.append(link)
    link.click()
  } finally {
    link.remove()
    // Give the browser a chance to start reading the blob.
    window.setTimeout(() => URL.revokeObjectURL(url), 30000)
  }
}
