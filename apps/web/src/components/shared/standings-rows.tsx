import { memo, useCallback, useId, useRef, useState } from 'react'
import {
  displayPlayerName,
  formatPercent,
  formatRecord,
  standingStatusLabel,
} from '@paper-pairings/core'
import type { StandingRow } from '@paper-pairings/core'
import type { KeyboardEvent, RefCallback } from 'react'
import { cn } from '@/lib/utils'

// One standings row as the player and public standings render it: the
// public projection (model/publicResults.ts standingRowProjection), plus the
// player view's own "is this me" marker where there is one.
export type StandingsRowData = Omit<StandingRow, 'isMe'> & { isMe?: boolean }

// Keep every rank available to browser Find and screen-reader list navigation.
// Only the last focused disclosure participates in the page's Tab order.
export function StandingsRows({ rows }: { rows: Array<StandingsRowData> }) {
  return rows.length ? <RankedList rows={rows} /> : null
}

function RankedList({ rows }: { rows: Array<StandingsRowData> }) {
  const hintId = useId()
  const [index, setIndex] = useState(0)
  const active = Math.min(index, rows.length - 1)

  // A live update can remove the focused rank. Transfer focus to the new
  // tab stop only if the old one still had focus when React detached it.
  const restoreFocus = useRef(false)
  const tabStop = useCallback<RefCallback<HTMLButtonElement>>((button) => {
    if (!button) return
    if (restoreFocus.current) button.focus()
    return () => {
      restoreFocus.current = document.activeElement === button
    }
  }, [])

  function navigate(event: KeyboardEvent<HTMLOListElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    let next
    switch (event.key) {
      case 'ArrowDown':
        next = active + 1
        break
      case 'ArrowUp':
        next = active - 1
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = rows.length - 1
        break
      default:
        return
    }
    event.preventDefault()
    event.currentTarget.children.item(next)?.querySelector('button')?.focus()
  }

  return (
    <div className="grid min-w-0 gap-2">
      <p id={hintId} className="text-xs/relaxed text-muted-foreground">
        Use the Up and Down arrows to move between players, Home or End to jump
        to the first or last, and Enter or Space to show or hide tiebreakers.
      </p>
      <ol
        role="list"
        aria-label="Standings by rank"
        aria-describedby={hintId}
        onKeyDown={navigate}
        className="grid min-w-0 gap-1.5"
      >
        {rows.map((row, i) => (
          <StandingsRow
            key={row.rank}
            row={row}
            index={i}
            onFocusRow={setIndex}
            tabStop={active === i ? tabStop : undefined}
            hintId={i === 0 ? hintId : undefined}
          />
        ))}
      </ol>
    </div>
  )
}

// Leave room for Player View's fixed bars on focus and again after expansion,
// when a long name and tiebreakers can make the row considerably taller.
function revealFocusedRow(element: HTMLElement | null) {
  element?.closest('button:focus-visible')?.scrollIntoView({ block: 'nearest' })
}

// Moving focus only needs to update two buttons, even in a full field.
const StandingsRow = memo(function StandingsRow({
  row,
  index,
  onFocusRow,
  tabStop,
  hintId,
}: {
  row: StandingsRowData
  index: number
  onFocusRow: (index: number) => void
  tabStop?: RefCallback<HTMLButtonElement>
  hintId?: string
}) {
  const [expanded, setExpanded] = useState(false)
  const statusLabel = standingStatusLabel(row)

  return (
    <li className="min-w-0">
      <button
        ref={tabStop}
        type="button"
        tabIndex={tabStop ? 0 : -1}
        onFocus={(event) => {
          onFocusRow(index)
          revealFocusedRow(event.currentTarget)
        }}
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
        aria-describedby={hintId}
        className={cn(
          'w-full scroll-mt-16 scroll-mb-20 rounded-md border px-3 py-2 text-left focus-visible:focus-ring',
          row.isMe ? 'border-primary bg-primary/5' : 'border-border',
        )}
      >
        <span className="flex items-center gap-3">
          <span className="w-9 shrink-0 text-sm font-semibold tabular-nums text-muted-foreground">
            {row.rank}
          </span>
          <span className="min-w-0 flex-1 text-sm font-medium">
            <span className={expanded ? 'wrap-anywhere' : 'block truncate'}>
              {displayPlayerName(row.name)}
              {row.isMe ? (
                <span className="text-muted-foreground"> (you)</span>
              ) : null}
            </span>
            {statusLabel ? (
              <span className="block text-xs font-normal text-muted-foreground">
                {statusLabel}
              </span>
            ) : null}
          </span>
          <span className="text-sm tabular-nums text-muted-foreground">
            {formatRecord(row.matchWins, row.matchLosses, row.matchDraws)}
          </span>
          <span className="w-10 text-right text-sm font-semibold tabular-nums">
            {row.matchPoints}
          </span>
        </span>
        {expanded ? (
          <span
            ref={revealFocusedRow}
            className="mt-1.5 block pl-12 text-xs text-muted-foreground"
          >
            OMW {formatPercent(row.opponentMatchWinPct)} · GW{' '}
            {formatPercent(row.gameWinPct)} · OGW{' '}
            {formatPercent(row.opponentGameWinPct)}
          </span>
        ) : null}
      </button>
    </li>
  )
})
