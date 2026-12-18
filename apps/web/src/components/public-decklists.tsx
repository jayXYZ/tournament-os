import { useEffect, useRef, useState } from 'react'
import { CatchBoundary, Link } from '@tanstack/react-router'
import { usePublicDecklists } from '@paper-pairings/core'
import { ChevronLeft, ChevronRight, ScrollText } from 'lucide-react'
import type { DecklistReaderProps } from '@paper-pairings/core'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'

export type DecklistSelection = {
  code?: string
  select: (code?: string) => void
}

export function PublicDecklists({
  selection,
  ...event
}: Omit<DecklistReaderProps, 'code'> & { selection?: DecklistSelection }) {
  // Only the event route owns a URL selection. The editor and Player View
  // use local state so looking up a list never navigates away from a draft.
  const [localCode, setLocalCode] = useState<string>()
  const { code, select } = selection ?? {
    code: localCode,
    select: setLocalCode,
  }
  const [open, setOpen] = useState(!!code)
  return (
    <Dialog
      open={open || !!code}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next && code) select(undefined)
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className="w-fit">
          <ScrollText aria-hidden="true" /> Decklists
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] grid-rows-[auto_minmax(0,1fr)]">
        <CatchBoundary
          getResetKey={() => event.publicCode}
          errorComponent={({ reset }) => (
            <DialogHeader>
              <DialogTitle>Decklists</DialogTitle>
              <DialogDescription role="alert">
                Could not load decklists.
              </DialogDescription>
              <Button onClick={reset}>Retry</Button>
            </DialogHeader>
          )}
        >
          <Reader
            {...event}
            code={code}
            select={(next) => {
              setOpen(true)
              select(next)
            }}
          />
        </CatchBoundary>
      </DialogContent>
    </Dialog>
  )
}

function Reader(props: DecklistReaderProps & DecklistSelection) {
  const { code, select } = props
  const { status, boards, search, setSearch, players } =
    usePublicDecklists(props)
  const searchField = useRef<HTMLInputElement>(null)
  const back = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (code) back.current?.focus()
    else searchField.current?.focus()
  }, [code])
  return (
    <>
      <DialogHeader className="min-w-0 pr-8">
        <DialogTitle>Decklists</DialogTitle>
        {code ? (
          <Button
            className="w-fit"
            ref={back}
            variant="ghost"
            size="sm"
            onClick={() => select(undefined)}
          >
            <ChevronLeft aria-hidden="true" /> All players
          </Button>
        ) : (
          <Input
            ref={searchField}
            type="search"
            aria-label="Search players"
            placeholder="Search players"
            maxLength={200}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        )}
        <DialogDescription role="status" className="wrap-anywhere">
          {status}
        </DialogDescription>
      </DialogHeader>
      <div
        key={code ?? 'directory'}
        className="min-w-0 space-y-4 overflow-y-auto overscroll-contain"
      >
        {players?.map((player) => (
          <button
            key={player.code}
            type="button"
            className="flex min-h-11 w-full items-center justify-between gap-2 rounded-md px-2 text-left wrap-anywhere hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            onClick={() => select(player.code)}
          >
            {player.name}
            <ChevronRight
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground"
            />
          </button>
        ))}
        {boards.map(({ title, cards, total, companion }) => (
          <section key={title}>
            <h3 className="flex justify-between border-b pb-2 font-semibold">
              {title} <span className="tabular-nums">{total}</span>
            </h3>
            <ul className="mt-2 space-y-1">
              {cards.map(({ name, quantity }) => (
                <li key={name} className="flex gap-3 wrap-anywhere">
                  <span className="min-w-8 text-right text-muted-foreground tabular-nums">
                    {quantity}
                  </span>
                  {name}
                  {companion === name ? ' · 1 declared Companion' : null}
                </li>
              ))}
            </ul>
          </section>
        ))}
        {code && boards.length > 0 && (
          <Link
            to="/tournaments/$tournamentId"
            params={{ tournamentId: props.publicCode }}
            search={{ decklist: code, invite: props.inviteCode }}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-block underline underline-offset-4"
          >
            Open decklist in a new tab
          </Link>
        )}
      </div>
    </>
  )
}
