import { createContext, useContext, useMemo, useState } from 'react'
import { useMutation, useQuery } from 'convex/react'
import { Star, X } from 'lucide-react'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { RefObject } from 'react'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import { decklistTag } from '@/components/shared/decklist-window'
import { Button } from '@/components/ui/button'
import { useBusyAction } from '@/hooks/use-busy-action'

type Seat = Id<'tournamentRegistrations'>

export function FavoriteButton({
  row,
  name,
  disabled,
  returnFocus,
}: {
  row: {
    registration: {
      _id: Seat
      tournamentId: Id<'tournaments'>
      participantId: Id<'participants'>
    }
    favoriteMembershipId: Id<'organizationMemberships'>
    favorite: boolean
  }
  name: string
  disabled: boolean
  returnFocus?: RefObject<HTMLButtonElement | null>
}) {
  const save = useMutation(api.tournaments.registrations.setPlayerFavorite)
  const { busy, run } = useBusyAction()
  return (
    <Button
      data-sentry-block
      data-sentry-element="Control"
      type="button"
      variant="ghost"
      size="icon"
      className="focus-visible:outline-iris-11"
      disabled={disabled}
      aria-disabled={busy}
      aria-pressed={row.favorite}
      aria-label={`Favorite ${name} ${decklistTag(row.registration._id)}`}
      title={
        row.favorite
          ? 'Remove from my favorites'
          : 'Add to my favorites in this organization'
      }
      onClick={(event) => {
        if (busy) return
        const trigger = event.currentTarget
        void run(async () => {
          await save({
            tournamentId: row.registration.tournamentId,
            registrationId: row.registration._id,
            expectedParticipantId: row.registration.participantId,
            expectedMembershipId: row.favoriteMembershipId,
            favorite: !row.favorite,
          })
          // Unstarring in the filtered roster removes this button. Leave
          // focus alone if the organizer has already moved elsewhere.
          if (
            row.favorite &&
            (document.activeElement === trigger ||
              document.activeElement === document.body)
          )
            returnFocus?.current?.focus()
        }, 'Could not update your favorites.')
      }}
    >
      <Star
        aria-hidden
        className={
          row.favorite ? 'fill-current text-iris-a11' : 'text-muted-foreground'
        }
      />
    </Button>
  )
}

export function FavoritesFilter({
  active,
  onChange,
  buttonRef,
}: {
  active: boolean
  buttonRef?: RefObject<HTMLButtonElement | null>
  onChange: (value: boolean) => void
}) {
  return (
    <Button
      data-sentry-block
      data-sentry-element="Control"
      type="button"
      ref={buttonRef}
      variant={active ? 'default' : 'outline'}
      className="focus-visible:outline-iris-11"
      aria-pressed={active}
      title={
        active
          ? 'Clear favorites filter'
          : 'Show my favorites in this organization'
      }
      onClick={() => onChange(!active)}
    >
      <Star
        aria-hidden
        data-icon="inline-start"
        className={active ? 'fill-current' : undefined}
      />
      My favorites
      {active && <X aria-hidden data-icon="inline-end" />}
    </Button>
  )
}

export function NoFavorites() {
  return (
    <span role="status" className="inline-block max-w-sm whitespace-normal">
      No favorites match this view. Clear My favorites to see other players.
      Star players in Registrations.
    </span>
  )
}

const RoundFavorites = createContext<ReadonlySet<Seat>>(new Set())
export const RoundFavoritesProvider = RoundFavorites.Provider

export function FavoriteMark({ seat }: { seat: Seat }) {
  return useContext(RoundFavorites).has(seat) ? (
    // Performance traces only respect data-sentry-element on HTML elements.
    <span
      data-sentry-block
      data-sentry-element="Control"
      role="img"
      aria-label="My favorite"
    >
      <Star
        aria-hidden
        className="pointer-events-none mr-1 inline size-4 fill-current text-iris-a11"
      />
    </span>
  ) : null
}

export function useRoundFavorites(roundId: Id<'tournamentRounds'>) {
  const ids = useQuery(api.tournaments.registrations.roundFavorites, {
    roundId,
  })
  const seats = useMemo(() => new Set(ids), [ids])
  const [only, setOnly] = useState(false)
  return { seats, only, setOnly, loading: ids === undefined }
}
