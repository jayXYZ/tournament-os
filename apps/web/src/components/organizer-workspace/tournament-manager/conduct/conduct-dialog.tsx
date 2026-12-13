import { useState } from 'react'
import { useQuery } from 'convex/react'
import { FilePenLine, History } from 'lucide-react'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { useExpired } from './use-expired'
import { RecordForm } from './record-form'
import { ConductHistory } from './history'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { PairingRow } from '../pairings/pairing-row'
import { decklistTag } from '@/components/shared/decklist-window'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Button } from '@/components/ui/button'

export type Mode = 'record' | 'history'
export type Subject = {
  tournamentId: Id<'tournaments'>
  registrationId: Id<'tournamentRegistrations'>
}
type Player = { id: Subject['registrationId']; name: string }

export function ConductItems({
  live,
  disabled,
  open,
}: {
  live: boolean
  disabled?: boolean
  open: (mode: Mode) => void
}) {
  return (
    <>
      {live && (
        <DropdownMenuItem disabled={disabled} onSelect={() => open('record')}>
          <FilePenLine />
          Record warning or penalty
        </DropdownMenuItem>
      )}
      <DropdownMenuItem disabled={disabled} onSelect={() => open('history')}>
        <History />
        Conduct history
      </DropdownMenuItem>
    </>
  )
}

function label(player: Player) {
  return `${player.name} · Entry ${decklistTag(player.id)}`
}

export function ConductDialog({
  mode,
  tournamentId,
  players,
  pairing,
  onCloseAutoFocus,
  close,
}: {
  mode: Mode
  tournamentId: Subject['tournamentId']
  players: Array<Player>
  pairing?: PairingRow
  onCloseAutoFocus?: (event: Event) => void
  close: () => void
}) {
  const [selected, setSelected] = useState<Player | undefined>(
    players.length === 1 ? players[0] : undefined,
  )
  const subject = selected && { tournamentId, registrationId: selected.id }
  const session = useQuery(api.tournaments.conduct.session, subject ?? 'skip')
  const title =
    mode === 'record' ? 'Record warning or penalty' : 'Conduct history'
  const expired = useExpired(session?.expiresAt)
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto wrap-anywhere sm:max-w-lg print:hidden"
        onCloseAutoFocus={onCloseAutoFocus}
        data-sentry-block
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {session && <>{session.name} · </>}
            {pairing?.match.tableNumber !== undefined ? (
              <>Table {pairing.match.tableNumber} · </>
            ) : session?.tableNumber !== undefined && !pairing ? (
              <>Table {session.tableNumber} · </>
            ) : null}
            {selected ? label(selected) : 'Select the player.'}
          </DialogDescription>
        </DialogHeader>
        {!selected || !subject ? (
          players.map((p) => (
            <Button
              key={p.id}
              variant="outline"
              className="h-auto whitespace-normal"
              onClick={() => setSelected(p)}
            >
              {label(p)}
            </Button>
          ))
        ) : session === undefined ? (
          <p role="status">Checking access…</p>
        ) : !session || expired ? (
          <p role="alert">This history is unavailable.</p>
        ) : mode === 'history' ? (
          <ConductHistory key={session.viewer} subject={subject} />
        ) : session.live ? (
          <RecordForm
            key={session.viewer}
            subject={subject}
            pairing={pairing}
            session={session}
            close={close}
          />
        ) : (
          <p role="alert">New rulings require a tournament in progress.</p>
        )}
      </DialogContent>
    </Dialog>
  )
}
