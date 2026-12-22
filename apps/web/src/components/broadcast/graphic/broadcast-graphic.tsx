import { useEffect, useState } from 'react'
import { formatTimer } from '@paper-pairings/shared/timer-utils'
import type { FunctionReturnType } from 'convex/server'
import type { api } from '@paper-pairings/backend/convex/_generated/api'
import '@fontsource-variable/geist'
import './broadcast.css'

export type Graphic = FunctionReturnType<
  typeof api.tournaments.broadcast.source
>
type Match = Extract<Graphic, { kind: 'match' }>
type Result = Extract<Graphic, { kind: 'result' }>

const testPattern: Match = {
  kind: 'match',
  event: 'Paper Pairings • Test signal',
  round: 'Round 3',
  table: 1,
  left: { name: 'Alex Rivers', life: 17, wins: 1 },
  right: { name: 'Sam Ito', life: 9, wins: 0 },
  draws: 0,
  bestOf: 3,
  theme: { palette: 'mint' },
  clock: { kind: 'paused', remainingMs: 1_526_000 },
}

function Clock({ clock }: { clock: NonNullable<Match['clock']> }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (clock.kind !== 'running') return
    const tick = () => setNow(Date.now())
    tick()
    const interval = window.setInterval(tick, 250)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [clock.kind])
  const ms = clock.kind === 'running' ? clock.endsAt - now : clock.remainingMs
  return (
    <>
      <div className="pp-bug-label">
        Round time
        {clock.kind === 'paused' && (
          <span className="pp-bug-pause" role="img" aria-label="Paused" />
        )}
      </div>
      <div className="pp-bug-time" data-overtime={ms < 0}>
        {formatTimer(ms)}
      </div>
    </>
  )
}

function Draws({ count }: { count: number }) {
  if (!count) return null
  return (
    <span>
      {' '}
      • {count} {count === 1 ? 'draw' : 'draws'}
    </span>
  )
}

function Middle({ frame }: { frame: Match | Result }) {
  if (frame.kind === 'result') {
    const { outcome } = frame
    return outcome.kind === 'complete' ? (
      <strong>Match complete</strong>
    ) : (
      <>
        <div className="pp-bug-label">
          Final
          <Draws count={outcome.draws} />
        </div>
        <strong className="pp-bug-score">
          {outcome.leftWins} – {outcome.rightWins}
        </strong>
      </>
    )
  }
  return frame.clock ? (
    <Clock key={frame.clock.kind} clock={frame.clock} />
  ) : (
    <>
      <div className="pp-bug-label">Table</div>
      <strong className="pp-bug-score">{frame.table}</strong>
    </>
  )
}

function Seat({
  frame,
  side,
}: {
  frame: Match | Result
  side: 'left' | 'right'
}) {
  const player = frame[side]
  const name = typeof player === 'string' ? player : player.name
  const playing = typeof player !== 'string'
  return (
    <div className="pp-bug-side" data-side={side}>
      <div className="pp-bug-person">
        <bdi className="pp-bug-name">{name}</bdi>
        {playing && (
          <div className="pp-bug-label">
            {player.wins} {player.wins === 1 ? 'game' : 'games'} won
          </div>
        )}
      </div>
      {playing && (
        <span
          role="img"
          className="pp-bug-life"
          style={{
            fontSize: Math.min(4.65, 11.4 / String(player.life).length) + 'cqw',
          }}
          aria-label={player.life + ' life'}
        >
          {player.life}
        </span>
      )}
    </div>
  )
}

// Contain all artwork in one transparent 16:9 plane. Preview and OBS can
// have very different pixel sizes, but always frame the same camera crop.
export function BroadcastGraphicView({ graphic }: { graphic: Graphic }) {
  if (graphic.kind === 'blank') return null
  const frame = graphic.kind === 'test' ? testPattern : graphic
  const { logoUrl, palette } = frame.theme
  return (
    <div className="pp-bug" data-palette={palette} data-kind={frame.kind}>
      <div className="pp-bug-bar">
        <div className="pp-bug-banner">
          {logoUrl && (
            <img
              key={logoUrl}
              src={logoUrl}
              referrerPolicy="no-referrer"
              alt=""
              onError={(event) => {
                event.currentTarget.hidden = true
              }}
            />
          )}
          <bdi>{frame.event}</bdi>
          <span>{frame.round}</span>
          {(frame.kind === 'result' || frame.clock) && (
            <span>Table {frame.table}</span>
          )}
          {frame.kind === 'match' && (
            <span>
              Best of {frame.bestOf}
              <Draws count={frame.draws} />
            </span>
          )}
        </div>
        <div className="pp-bug-board">
          <Seat frame={frame} side="left" />
          <div className="pp-bug-center">
            <Middle frame={frame} />
          </div>
          <Seat frame={frame} side="right" />
        </div>
      </div>
    </div>
  )
}
