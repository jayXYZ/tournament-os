import { Link } from '@tanstack/react-router'
import { seatStatus, useCheckInSelf } from '@paper-pairings/core'
import { Check, Swords } from 'lucide-react'
import { Countdown } from './countdown'
import type { MySeat } from '@paper-pairings/core'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { useBusyAction } from '@/hooks/use-busy-action'
import { useAnnounceSeatCard } from '@/components/player-alerts/seat-surface'

// The seat an on-demand event gave the viewer: check in, wait for the others,
// or go and play.
export function SeatCard({
  seat,
  here = false,
}: {
  seat: MySeat
  // Shown on the session's own page, which needs no link to itself.
  here?: boolean
}) {
  const { checkIn, name, publicCode } = seat
  const playing = seat.lifecycle === 'in_progress'
  const card = useAnnounceSeatCard(seat.tournamentId)
  return (
    <section
      ref={card}
      aria-label="Your seat"
      className="flex flex-col items-start gap-3 rounded-lg border border-primary/40 bg-primary/5 p-4"
    >
      <h2 className="font-medium wrap-anywhere">
        {playing ? `You’re playing in ${name}` : `You have a seat in ${name}`}
      </h2>
      {checkIn && !checkIn.done ? (
        <CheckIn seat={seat} by={checkIn.by} />
      ) : (
        !playing && (
          <p role="status" className="flex items-center gap-2 text-sm">
            {checkIn && (
              <Check className="size-4 shrink-0" aria-hidden="true" />
            )}
            {seatStatus(seat)}
          </p>
        )
      )}
      {playing ? (
        <Button asChild>
          <Link
            to="/tournaments/$tournamentId/play"
            params={{ tournamentId: publicCode }}
          >
            <Swords data-icon="inline-start" />
            Open my player view
          </Link>
        </Button>
      ) : here ? null : (
        <Link
          to="/tournaments/$tournamentId"
          params={{ tournamentId: publicCode }}
          className="text-sm underline underline-offset-4"
        >
          Session details, or give up your seat
        </Link>
      )}
    </section>
  )
}

function CheckIn({ seat, by }: { seat: MySeat; by: number | undefined }) {
  const checkIn = useCheckInSelf()
  const { busy, run } = useBusyAction()
  return (
    <>
      <p className="text-sm">
        {by === undefined ? (
          'Check in to keep it.'
        ) : (
          <>
            Check in within{' '}
            <strong>
              <Countdown by={by} />
            </strong>{' '}
            or it goes to the next player in line.
          </>
        )}
      </p>
      <Button
        type="button"
        size="lg"
        disabled={busy}
        onClick={() =>
          void run(
            () => checkIn({ tournamentId: seat.tournamentId }),
            'Could not check you in.',
          )
        }
      >
        {busy ? <Spinner /> : null}
        Check in
      </Button>
    </>
  )
}
