import { useMemo, useState } from 'react'
import { useAction, useMutation } from 'convex/react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { useCardCatalog } from '@paper-pairings/core'
import { cardNameKey } from '@paper-pairings/shared/decklist'
import { MAX_CARD_NAME_LENGTH } from '@paper-pairings/shared/decklist-limits'
import { useManagedTournament } from '../tournament-manager/tournament-manager-context'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { Catalog } from '@paper-pairings/shared/decklist-coverage'
import type { FunctionReturnType } from 'convex/server'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useBusyAction } from '@/hooks/use-busy-action'

type Output = FunctionReturnType<typeof api.broadcasts.cards.list>[number]
type Card = NonNullable<Output['card']>
type Printings = FunctionReturnType<typeof api.broadcasts.cards.printings>

const MAX_RESULTS = 8

// Names from the weekly catalog, so the search works while Scryfall is away.
// The card with exactly this name comes first, then names that start with it.
export function cardsFor(cards: Catalog['cards'], search: string) {
  const text = cardNameKey(search)
  if (text.length < 2) return []
  const exact = new Set<string>()
  const starting = new Set<string>()
  const containing = new Set<string>()
  for (const [key, [name, , , canonical]] of cards) {
    const at = key.indexOf(text)
    if (at < 0) continue
    // One face of a card, or a name it was also printed under, finds the card.
    const found = key === text ? exact : at === 0 ? starting : containing
    found.add(canonical ?? name)
  }
  const byName = (names: Set<string>) =>
    [...names].sort((a, b) => a.length - b.length || a.localeCompare(b))
  return [
    ...new Set([...exact, ...byName(starting), ...byName(containing)]),
  ].slice(0, MAX_RESULTS)
}

// Finds a card and shows it at once. OBS decides when it is on stream.
export function CardControls({
  broadcastId,
  offline,
  output: { card, label, outputId },
}: {
  broadcastId: Id<'broadcasts'>
  offline: boolean
  output: Output
}) {
  const { tournamentId } = useManagedTournament()
  const setCard = useMutation(api.broadcasts.cards.set)
  const { busy, run } = useBusyAction()
  const [search, setSearch] = useState('')
  // A megabyte the first time, so it waits for someone to look for a card.
  const [searching, setSearching] = useState(false)
  const catalog = useCardCatalog(searching)
  const results = useMemo(
    () => (catalog ? cardsFor(catalog.cards, search) : []),
    [catalog, search],
  )
  const show = (
    next: {
      name: string
      printingId: string | null
      face: Card['face']
    } | null,
    // The card this press was about. A new card goes up whatever is there.
    replaces: string | null,
  ) =>
    void run(async () => {
      await setCard({ outputId, tournamentId, card: next, replaces })
      setSearch('')
    }, 'Could not change the card.')
  const choose = (name: string) =>
    show({ name, printingId: null, face: 'front' }, null)
  const id = `card-${outputId}`

  return (
    <article
      aria-label={label}
      className="flex min-w-0 flex-col gap-4 rounded-lg border border-border p-4"
    >
      <div>
        <h3 className="text-sm font-semibold">{label}</h3>
        <p className="text-sm text-muted-foreground">
          {card?.name ?? 'No card on the overlay'}
        </p>
      </div>
      {card && (
        <div className="flex flex-wrap items-start gap-4">
          <img
            // Never the last card's picture under this one's name.
            key={card.image}
            alt={card.name}
            src={card.image}
            width={126}
            height={176}
            className="shrink-0"
          />
          <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
            {card.twoSided && (
              <Button
                type="button"
                size="lg"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  show(
                    {
                      name: card.name,
                      printingId: card.printingId,
                      face: card.face === 'front' ? 'back' : 'front',
                    },
                    card.printingId,
                  )
                }
              >
                {card.face === 'front' ? 'Show the back' : 'Show the front'}
              </Button>
            )}
            <PrintingChoice
              key={card.name}
              broadcastId={broadcastId}
              busy={busy}
              card={card}
              offline={offline}
              onChoose={(printingId) =>
                show(
                  { name: card.name, printingId, face: card.face },
                  card.printingId,
                )
              }
            />
            <Button
              type="button"
              size="lg"
              variant="ghost"
              disabled={busy}
              onClick={() => show(null, card.printingId)}
            >
              Clear card
            </Button>
          </div>
        </div>
      )}
      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          // A card goes up at once, so a guess is not good enough.
          if (
            !busy &&
            results.length > 0 &&
            (results.length === 1 || catalog?.cards.has(cardNameKey(search)))
          )
            choose(results[0])
        }}
      >
        <Field>
          <FieldLabel htmlFor={id}>Find a card</FieldLabel>
          <Input
            id={id}
            type="search"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            maxLength={MAX_CARD_NAME_LENGTH}
            value={search}
            onFocus={() => setSearching(true)}
            onChange={(event) => setSearch(event.target.value)}
          />
        </Field>
        {results.length > 0 ? (
          <ul aria-label="Matching cards" className="flex flex-col gap-1">
            {results.map((name) => (
              <li key={name}>
                <Button
                  type="button"
                  size="lg"
                  variant="ghost"
                  className="w-full min-w-0 justify-start"
                  disabled={busy}
                  onClick={() => choose(name)}
                >
                  <span className="truncate">{name}</span>
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          search.trim().length > 1 && (
            <p role="status" className="text-sm text-muted-foreground">
              {catalog ? 'No card has that name.' : 'Loading card names…'}
            </p>
          )
        )}
      </form>
    </article>
  )
}

// The other printings come from Scryfall, so they are only asked for on
// request. The card itself never waits for them.
function PrintingChoice({
  broadcastId,
  busy,
  card,
  offline,
  onChoose,
}: {
  broadcastId: Id<'broadcasts'>
  busy: boolean
  card: Card
  offline: boolean
  onChoose: (printingId: string) => void
}) {
  const find = useAction(api.broadcasts.cards.printings)
  const [printings, setPrintings] = useState<Printings | null>(null)
  const { busy: finding, run } = useBusyAction()
  const [open, setOpen] = useState(false)
  // The list renders outside the desk's disabled fieldset, so it is closed
  // here, and stays closed when the connection returns.
  if (offline && open) setOpen(false)
  if (!printings)
    return (
      <Button
        type="button"
        size="lg"
        variant="outline"
        disabled={finding}
        onClick={() =>
          void run(
            async () =>
              setPrintings(await find({ broadcastId, name: card.name })),
            'Could not find other printings.',
          )
        }
      >
        {finding ? 'Finding printings…' : 'Other printings'}
      </Button>
    )
  return (
    <Select
      // The catalog's printing can be older than the ones found.
      value={
        printings.some(({ printingId }) => printingId === card.printingId)
          ? card.printingId
          : ''
      }
      open={open}
      onOpenChange={setOpen}
      disabled={busy || offline}
      onValueChange={onChoose}
    >
      <SelectTrigger aria-label="Printing" className="max-w-full">
        <SelectValue placeholder="Choose a printing" />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {printings.map(({ label, printingId }) => (
            <SelectItem key={printingId} value={printingId}>
              {label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
