import { tableSeatPositions } from '@paper-pairings/shared/draft'
import type { DraftTable } from '@paper-pairings/core'
import { cn } from '@/lib/utils'

// The viewer's draft table from above, turned so their own seat is nearest.
// The seats stay an ordered list, so a screen reader hears the same table.
export function DraftTableDiagram({ table }: { table: DraftTable }) {
  const mine = table.seats.findIndex((seat) => seat.seatNumber === table.mySeat)
  const positions = tableSeatPositions(table.seats.length, mine + 1)

  return (
    <div className="relative mx-auto aspect-square w-full max-w-md">
      <div
        aria-hidden="true"
        className="absolute inset-[29%] rounded-full border-2 bg-muted/50"
      />
      <ol aria-label="Draft table">
        {table.seats.map((seat, index) => {
          const isMine = index === mine
          const { x, y } = positions[index]
          return (
            <li
              key={seat.seatNumber}
              className="absolute flex w-[23%] -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-1 text-center"
              // The ring sits just inside the box, leaving room for names.
              style={{ left: `${50 + x * 38}%`, top: `${50 + y * 40}%` }}
            >
              <span
                className={cn(
                  'flex size-9 items-center justify-center rounded-full border bg-card text-sm font-semibold tabular-nums',
                  isMine &&
                    'border-accent-brand bg-accent-brand text-accent-brand-foreground',
                  seat.left && 'border-dashed text-muted-foreground',
                )}
              >
                <span className="sr-only">Seat </span>
                {seat.seatNumber}
              </span>
              <span
                className={cn(
                  'line-clamp-2 w-full text-xs/4 wrap-anywhere',
                  isMine ? 'font-semibold' : 'text-muted-foreground',
                  seat.left && 'italic',
                )}
              >
                {isMine ? 'You' : seat.left ? 'Left the event' : seat.label}
              </span>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
