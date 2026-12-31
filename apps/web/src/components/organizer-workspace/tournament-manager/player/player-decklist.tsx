import { useStaffDecklist } from '@paper-pairings/core'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import { decklistWindow } from '@/components/shared/decklist-window'
import { Skeleton } from '@/components/ui/skeleton'
import { useDeckClock } from '@/hooks/use-client-clock'

type CardEntry = { name: string; quantity: number }

const updatedFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
})

function cardCount(entries: Array<CardEntry>) {
  return entries.reduce((total, entry) => total + entry.quantity, 0)
}

// One player's submitted list as the organizer reads it for a deck check:
// both boards with their counts, exactly as the server canonicalized them
// (merged duplicates, submission order). Mounted only while the player
// dialog has the list expanded, so the full list is fetched on demand rather
// than with every dialog open.
export function PlayerDecklist({
  registrationId,
}: {
  registrationId: Id<'tournamentRegistrations'>
}) {
  const data = useStaffDecklist(registrationId, useDeckClock())

  if (data === undefined) {
    return (
      <div className="flex flex-col gap-2" aria-label="Loading decklist">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-4 w-40" />
      </div>
    )
  }

  const { decklist } = data
  if (decklist === null) {
    return (
      <p className="text-sm text-muted-foreground">
        No decklist has been submitted.
      </p>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-4 sm:grid-cols-2">
        <Board title="Maindeck" entries={decklist.maindeck} />
        <Board title="Sideboard" entries={decklist.sideboard} />
      </div>
      {decklist.companion ? (
        <p className="text-sm wrap-anywhere">
          Declared Companion · {decklist.companion} (included in sideboard)
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Last updated {updatedFormatter.format(decklist.updatedAt)}.
        {data.submissionOpen
          ? ` ${decklistWindow(data.deadline, data.timeZone)}`
          : null}
      </p>
    </div>
  )
}

function Board({
  title,
  entries,
}: {
  title: string
  entries: Array<CardEntry>
}) {
  return (
    <section className="min-w-0">
      <h3 className="flex items-baseline justify-between gap-2 border-b border-border pb-1 text-xs font-medium text-muted-foreground">
        {title}
        <span className="tabular-nums">{cardCount(entries)}</span>
      </h3>
      {entries.length === 0 ? (
        <p className="pt-1.5 text-sm text-muted-foreground">None</p>
      ) : (
        <ul className="pt-1.5 text-sm">
          {entries.map((entry) => (
            <li key={entry.name.toLowerCase()} className="flex gap-2 py-0.5">
              <span className="w-5 shrink-0 text-right text-muted-foreground tabular-nums">
                {entry.quantity}
              </span>
              <span className="min-w-0 break-words">{entry.name}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
