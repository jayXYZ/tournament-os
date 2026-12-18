import { formatPercent, formatRecord } from '@paper-pairings/core'
import type { api } from '@paper-pairings/backend/convex/_generated/api'
import type { FunctionReturnType } from 'convex/server'
import './round-sheet.css'

export type RoundPrint = NonNullable<
  FunctionReturnType<typeof api.tournaments.rounds.getRoundPrint>
>
type Pairings = Extract<RoundPrint, { kind: 'pairings' }>
type Player = Pairings['byes'][number]
export type Format = 'By last name' | 'By table' | 'Result slips' | 'Standings'

const names = new Intl.Collator('en', { sensitivity: 'base', numeric: true })

// Round stamps are display names only. Keep the original on paper, even
// when a compound surname or suffix makes this ordering imperfect.
function sortKey(name: string) {
  if (name === 'Unnamed player') return [name, '']
  const comma = name.indexOf(',')
  if (comma >= 0)
    return [name.slice(0, comma).trim(), name.slice(comma + 1).trim()]
  const words = name.split(/\s+/)
  return [words.pop() ?? name, words.join(' ')]
}

function byName({ tables, byes }: Pairings) {
  const rows = tables.flatMap(({ table, one, two }) => [
    { table, player: one, opponent: two },
    { table, player: two, opponent: one },
  ])
  return [
    ...rows,
    ...byes.map((player) => ({ table: null, player, opponent: null })),
  ]
    .map((row) => ({ ...row, key: sortKey(row.player.name) }))
    .sort(
      (a, b) =>
        names.compare(a.key[0], b.key[0]) ||
        names.compare(a.key[1], b.key[1]) ||
        a.player.number - b.player.number,
    )
}

function Name({ player }: { player: Player }) {
  return (
    <>
      <bdi>{player.name}</bdi> <small>#{player.number}</small>
    </>
  )
}

function Slip({
  data,
  match,
}: {
  data: Pairings
  match: Pairings['tables'][number]
}) {
  return (
    <div className="result-slip">
      <div>
        <strong>Table {match.table}</strong>
        <span>
          {data.round} · Best of {data.bestOf}
        </span>
      </div>
      {[match.one, match.two].map((player) => (
        <div key={player.number}>
          <span>
            <Name player={player} />
          </span>
          <span>
            Game wins <i />
          </span>
        </div>
      ))}
      <div>
        <span>
          Games drawn <i />
        </span>
        <span>
          <i className="judge-box" /> Judge needed
        </span>
      </div>
    </div>
  )
}

function pairingRows(data: Pairings, format: Format) {
  if (format === 'Result slips') {
    return data.tables.map((match) => (
      <tr key={match.table}>
        <td>
          <Slip data={data} match={match} />
        </td>
      </tr>
    ))
  }
  if (format === 'By table') {
    return (
      <>
        {data.tables.map(({ table, one, two }) => (
          <tr key={table}>
            <th scope="row">{table}</th>
            <td>
              <Name player={one} />
            </td>
            <td>
              <Name player={two} />
            </td>
          </tr>
        ))}
        {data.byes.map((player) => (
          <tr key={`bye-${player.number}`}>
            <th scope="row">{data.byeLabel}</th>
            <td colSpan={2}>
              <Name player={player} />
            </td>
          </tr>
        ))}
      </>
    )
  }
  return byName(data).map(({ player, opponent, table }) => (
    <tr key={player.number}>
      <th scope="row">
        <Name player={player} />
      </th>
      <td>{opponent && <Name player={opponent} />}</td>
      <td>{table ?? data.byeLabel}</td>
    </tr>
  ))
}

const columns = {
  'By last name': ['Player', 'Opponent', 'Table'],
  'By table': ['Table', 'Player 1', 'Player 2'],
  'Result slips': [],
  Standings: ['Rank', 'Player', 'W–L–D', 'Points', 'OMW%', 'GW%', 'OGW%'],
}

export function RoundSheet({
  data,
  format,
  generated,
}: {
  data: RoundPrint
  format: Format
  generated: string
}) {
  const headings = columns[format]
  const span = headings.length || 1
  return (
    <table className="round-sheet" data-format={format} aria-label={format}>
      <thead>
        <tr>
          <th colSpan={span}>
            <div className="sheet-title">{data.tournament}</div>
            <div>
              {data.phase} · {data.round} · {format}
            </div>
            <div className="sheet-time">Generated {generated}</div>
          </th>
        </tr>
        {headings.length > 0 && (
          <tr>
            {headings.map((label) => (
              <th key={label} scope="col">
                {label}
              </th>
            ))}
          </tr>
        )}
      </thead>
      <tbody>
        {data.kind === 'pairings'
          ? pairingRows(data, format)
          : data.rows.map((row) => (
              <tr key={row.rank}>
                <th scope="row">{row.rank}</th>
                <td>
                  <Name player={row.player} />
                </td>
                <td>
                  {formatRecord(row.matchWins, row.matchLosses, row.matchDraws)}
                </td>
                <td>{row.matchPoints}</td>
                <td>{formatPercent(row.opponentMatchWinPct)}</td>
                <td>{formatPercent(row.gameWinPct)}</td>
                <td>{formatPercent(row.opponentGameWinPct)}</td>
              </tr>
            ))}
      </tbody>
    </table>
  )
}
