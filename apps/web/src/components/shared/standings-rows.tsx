import {
  memo,
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import {
  displayPlayerName,
  formatPercent,
  formatRecord,
  standingStatusLabel,
} from '@paper-pairings/core'
import type { StandingRow } from '@paper-pairings/core'
import type { KeyboardEvent, RefCallback } from 'react'
import { cn } from '@/lib/utils'

// Most events fit under this, and have nothing worth skipping.
const SKIP_FROM = 100

// One standings row: the public projection (model/publicResults.ts
// standingRowProjection), plus the player view's own "is this me" marker or,
// in the staff list, who has left the event.
export type StandingsRowData = Omit<StandingRow, 'isMe'> & {
  isMe?: boolean
  registrationStatus?: Parameters<
    typeof standingStatusLabel
  >[0]['registrationStatus']
}

// Keep every rank available to browser Find and screen-reader list navigation.
// In a long list the browser skips the layout and paint of rows outside the
// view instead (content-visibility), so the whole field stays on the page.
// Only the last focused disclosure participates in the page's Tab order.
export function StandingsRows({
  rows,
  emptyMessage = 'No players hold a placement.',
}: {
  rows: Array<StandingsRowData>
  emptyMessage?: string
}) {
  // A live update can remove the focused rank. Transfer focus to the new
  // tab stop only if the old one still had focus when React detached it.
  const focusTarget = useRef<HTMLElement | null>(null)
  const restoreFocus = useRef(false)
  const tabStop = useCallback<RefCallback<HTMLElement>>((element) => {
    if (!element) return
    focusTarget.current = element
    if (restoreFocus.current) {
      restoreFocus.current = false
      element.focus()
    }
    return () => {
      focusTarget.current = null
      restoreFocus.current = document.activeElement === element
    }
  }, [])

  // Playoff results can add status lines above the same focused button.
  // Recheck its position after React has committed all the new rows.
  useLayoutEffect(() => {
    revealFocusedRow(focusTarget.current)
  }, [rows])

  if (!rows.length) {
    return (
      <p
        ref={tabStop}
        tabIndex={-1}
        role="status"
        className="focus-visible:focus-ring-outset"
      >
        {emptyMessage}
      </p>
    )
  }
  return <RankedList rows={rows} tabStop={tabStop} />
}

function RankedList({
  rows,
  tabStop,
}: {
  rows: Array<StandingsRowData>
  tabStop: RefCallback<HTMLButtonElement>
}) {
  const hintId = useId()
  // A filtered list can lose earlier rows without losing the focused rank.
  // If the rank itself disappears, use the next one or the new last row.
  const [rank, setRank] = useState(0)
  const nextRank = rows.findIndex((row) => row.rank >= rank)
  const active = nextRank < 0 ? rows.length - 1 : nextRank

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
      case 'PageDown':
        next = Math.min(active + 10, rows.length - 1)
        break
      case 'PageUp':
        next = Math.max(active - 10, 0)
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
        Move one row with Up or Down, or ten with Page Up or Page Down. Home or
        End jumps to the first or last row. Enter or Space toggles tiebreakers.
      </p>
      <ol
        role="list"
        aria-label="Standings by rank"
        onKeyDown={navigate}
        className="grid min-w-0 gap-1.5"
      >
        {rows.map((row, i) => (
          <StandingsRow
            key={row.rank}
            row={row}
            skippable={rows.length > SKIP_FROM}
            onFocusRow={setRank}
            tabStop={active === i ? tabStop : undefined}
            hintId={active === i ? hintId : undefined}
          />
        ))}
      </ol>
    </div>
  )
}

// The document's scroll padding tracks the visible bars and safe insets.
// Recheck after expansion because long names and tiebreakers can wrap.
function revealFocusedRow(element: HTMLElement | null) {
  element?.closest('button:focus-visible')?.scrollIntoView({ block: 'nearest' })
}

// Moving focus only needs to update two buttons, even in a full field.
const StandingsRow = memo(function StandingsRow({
  row,
  skippable,
  onFocusRow,
  tabStop,
  hintId,
}: {
  row: StandingsRowData
  skippable: boolean
  onFocusRow: (rank: number) => void
  tabStop?: RefCallback<HTMLButtonElement>
  hintId?: string
}) {
  const [expanded, setExpanded] = useState(false)
  const statusLabel = standingStatusLabel(row)
  const name = displayPlayerName(row.name)
  const record = formatRecord(row.matchWins, row.matchLosses, row.matchDraws)
  const points =
    row.matchPoints === 1 ? '1 match point' : `${row.matchPoints} match points`
  const tiebreakers = `OMW ${formatPercent(row.opponentMatchWinPct)} · GW ${formatPercent(row.gameWinPct)} · OGW ${formatPercent(row.opponentGameWinPct)}`
  // Chromium leaves skipped content out of the accessibility tree, so name the
  // row here. Voice commands need the visible text inside that name, so the
  // spaces between the parts below match these.
  const label = [
    `Rank ${row.rank}`,
    row.isMe ? `${name} (you)` : name,
    statusLabel,
    record,
    row.matchPoints,
    expanded ? tiebreakers : null,
  ]
    .filter((part) => part !== null)
    .join(' ')
  // Explain the compact scores separately, including on non-tab-stop rows.
  const detailsId = useId()
  const details = [`record ${record}`, points]
  if (expanded) {
    details.push(
      `OMW, opponents’ match-win percentage ${formatPercent(row.opponentMatchWinPct)}`,
      `GW, game-win percentage ${formatPercent(row.gameWinPct)}`,
      `OGW, opponents’ game-win percentage ${formatPercent(row.opponentGameWinPct)}`,
    )
  }

  return (
    <li className="min-w-0">
      <button
        ref={tabStop}
        type="button"
        tabIndex={tabStop ? 0 : -1}
        onFocus={(event) => {
          onFocusRow(row.rank)
          revealFocusedRow(event.currentTarget)
        }}
        onClick={(event) => {
          // WebKit does not focus a button on a pointer click.
          event.currentTarget.focus({ preventScroll: true })
          setExpanded((value) => !value)
        }}
        aria-label={label}
        aria-expanded={expanded}
        aria-describedby={hintId ? `${detailsId} ${hintId}` : detailsId}
        className={cn(
          'w-full rounded-md border px-3 py-2 text-left focus-visible:focus-ring-inset',
          row.isMe ? 'border-primary bg-primary/5' : 'border-border',
        )}
      >
        <span
          className={cn(
            'flex items-center gap-3',
            // An open row's name can wrap, and its height must be right as soon
            // as it opens for the scroll that reveals it.
            skippable && !expanded && '[content-visibility:auto]',
            statusLabel
              ? '[contain-intrinsic-block-size:auto_2.25rem]'
              : '[contain-intrinsic-block-size:auto_1.25rem]',
          )}
        >
          <span className="w-9 shrink-0 text-sm font-semibold tabular-nums text-muted-foreground">
            {row.rank}
          </span>{' '}
          <span className="min-w-0 flex-1 text-sm font-medium">
            <span className={expanded ? 'wrap-anywhere' : 'block truncate'}>
              {name}
              {row.isMe ? (
                <span className="text-muted-foreground"> (you)</span>
              ) : null}
            </span>{' '}
            {statusLabel ? (
              <span className="block text-xs font-normal text-muted-foreground">
                {statusLabel}
              </span>
            ) : null}
          </span>{' '}
          <span className="text-sm tabular-nums text-muted-foreground">
            {record}
          </span>{' '}
          <span className="w-10 text-right text-sm font-semibold tabular-nums">
            {row.matchPoints}
          </span>
        </span>{' '}
        {expanded ? (
          <span
            ref={revealFocusedRow}
            className="mt-1.5 block pl-12 text-xs text-muted-foreground"
          >
            {tiebreakers}
          </span>
        ) : null}
      </button>
      <span hidden id={detailsId}>
        {details.join(', ')}
      </span>
    </li>
  )
})
