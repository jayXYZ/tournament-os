import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { CatchBoundary, Link } from '@tanstack/react-router'
import { useOpponentDecklist, usePublicDecklists } from '@paper-pairings/core'
import { ChevronLeft, ChevronRight, ScrollText } from 'lucide-react'
import type {
  DecklistReaderProps,
  OpponentDecklistLink,
} from '@paper-pairings/core'
import { LongList } from '@/components/shared/long-list'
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
  const read = useCallback(
    (next?: string) => {
      setOpen(true)
      select(next)
    },
    [select],
  )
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
          <Reader {...event} code={code} select={read} />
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
      {!code && (
        <div className="-m-1 min-w-0 scroll-py-1 overflow-y-auto overscroll-contain p-1">
          <PlayerList players={players} select={select} />
        </div>
      )}
      {code && (
        <div
          key={code}
          className="-m-1 min-w-0 scroll-py-1 space-y-4 overflow-y-auto overscroll-contain p-1"
        >
          <Boards boards={boards} />
          {boards.length > 0 && (
            <Link
              to="/tournaments/$tournamentId"
              params={{ tournamentId: props.publicCode }}
              search={{ decklist: code, invite: props.inviteCode }}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-block rounded-sm underline underline-offset-4 focus-visible:focus-ring-outset"
            >
              Open decklist in a new tab
            </Link>
          )}
        </div>
      )}
    </>
  )
}

// Typing in the search box, or an update to the page around it, must not
// redraw every name.
const PlayerList = memo(function PlayerList({
  players,
  select,
}: Pick<ReturnType<typeof usePublicDecklists>, 'players'> &
  Pick<DecklistSelection, 'select'>) {
  return (
    <LongList
      items={players ?? []}
      getKey={(player) => player.code}
      rowHeight={60}
      betweenClassName="pt-4"
    >
      {(player) => (
        <button
          type="button"
          className="flex min-h-11 w-full items-center justify-between gap-2 rounded-md px-2 text-left wrap-anywhere hover:bg-muted focus-visible:focus-ring-inset"
          onClick={() => select(player.code)}
        >
          {player.name}
          <ChevronRight
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground"
          />
        </button>
      )}
    </LongList>
  )
})

function Boards({
  boards,
}: Pick<ReturnType<typeof usePublicDecklists>, 'boards'>) {
  return (
    <>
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
    </>
  )
}

export function OpponentDecklist({ link }: { link: OpponentDecklistLink }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className="w-fit">
          <ScrollText aria-hidden="true" /> View opponent’s decklist
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] grid-rows-[auto_minmax(0,1fr)]">
        <CatchBoundary
          getResetKey={() => link.token}
          errorComponent={({ reset }) => (
            <DialogHeader>
              <DialogTitle>Opponent’s decklist</DialogTitle>
              <DialogDescription role="alert">
                Could not load decklist.
              </DialogDescription>
              <Button onClick={reset}>Retry</Button>
            </DialogHeader>
          )}
        >
          <OpponentReader link={link} />
        </CatchBoundary>
      </DialogContent>
    </Dialog>
  )
}

function OpponentReader({ link }: { link: OpponentDecklistLink }) {
  const { status, boards } = useOpponentDecklist(link)
  return (
    <>
      <DialogHeader className="min-w-0 pr-8">
        <DialogTitle>Opponent’s decklist</DialogTitle>
        <DialogDescription role="status" className="wrap-anywhere">
          {status}
        </DialogDescription>
      </DialogHeader>
      <div className="min-w-0 space-y-4 overflow-y-auto overscroll-contain">
        <Boards boards={boards} />
      </div>
    </>
  )
}
