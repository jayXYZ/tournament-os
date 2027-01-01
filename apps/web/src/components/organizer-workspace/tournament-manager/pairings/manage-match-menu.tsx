import { useEffect, useRef, useState } from 'react'
import { useMutation } from 'convex/react'
import {
  ClipboardPen,
  Flag,
  FlagOff,
  MoreHorizontal,
  RotateCcw,
  ScrollText,
  TimerReset,
  Unlink,
  UserRoundX,
} from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { mutationErrorMessage } from '@paper-pairings/core'
import { ConductDialog, ConductItems } from '../conduct/conduct-dialog'
import { AdjudicationDialog } from '../adjudication-dialog'
import { DeckCheckDialog } from './deck-check-dialog'
import { EnterResultDialog } from './enter-result-dialog'
import { TableStatusDialog } from './table-status-dialog'
import { TimeExtensionDialog } from './time-extension-dialog'
import type { Mode } from '../conduct/conduct-dialog'
import type { BestOf } from '@paper-pairings/shared/match-structure'
import type { PairingRow } from './pairing-row'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

export type ManagedMatch = {
  matchId: PairingRow['match']['_id']
  trigger: HTMLButtonElement | null
}

export function ManageMatchMenu({
  row,
  bestOf,
  allowDraws,
  canEditPairings,
  canEnterResults,
  isPublishedLiveRound,
  onManage,
}: {
  row: PairingRow
  bestOf: BestOf
  allowDraws: boolean
  canEditPairings: boolean
  canEnterResults: boolean
  /** Whether this is the live, published round the round timer runs for. */
  isPublishedLiveRound: boolean
  /** Told which match has its menu or a dialog open, then null. */
  onManage: (managed: ManagedMatch | null) => void
}) {
  const isBye = row.players.some((player) => player.isBye)
  const trigger = useRef<HTMLButtonElement>(null)
  const [dialog, setDialog] = useState<
    Mode | 'decks' | 'result' | 'time' | 'status' | 'forfeit' | 'no_show' | null
  >(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const matchId = row.match._id
  const managing = menuOpen || dialog !== null
  useEffect(() => {
    if (!managing) return
    onManage({ matchId, trigger: trigger.current })
    return () => onManage(null)
  }, [managing, matchId, onManage])
  const canChangeStatus =
    isPublishedLiveRound &&
    !isBye &&
    row.players.length === 2 &&
    row.match.tableNumber !== undefined &&
    row.match.matchStatus === 'upcoming'

  function closeDialog() {
    setDialog(null)
  }

  // The menu item has unmounted by the time its dialog closes.
  function focusTrigger(event: Event) {
    event.preventDefault()
    trigger.current?.focus()
  }

  // Mirrors the backend gate (model/timer.ts setMatchTimeExtension): a bye
  // has no match time, and a finished match has none left to extend — its
  // existing extension can only be removed.
  const hasExtension = row.match.timeExtension !== undefined
  const finished =
    row.match.matchStatus === 'completed' ||
    row.match.matchStatus === 'cancelled'
  const extensionAvailable =
    isPublishedLiveRound && !isBye && (hasExtension || !finished)
  const canCheckDecks =
    isPublishedLiveRound &&
    !finished &&
    !isBye &&
    row.players.length === 2 &&
    row.match.tableNumber !== undefined
  const extensionActionLabel = !hasExtension
    ? 'Add time extension'
    : finished
      ? 'Remove time extension'
      : 'Edit time extension'
  // If the match stops being extendable while the dialog is open (the round
  // completes, or its result lands and the extension is removed), the dialog
  // closes for good instead of reopening unasked when that changes back.
  if (
    (dialog === 'time' && !extensionAvailable) ||
    (dialog === 'status' && !isPublishedLiveRound) ||
    ((dialog === 'forfeit' || dialog === 'no_show') && !canEnterResults)
  ) {
    closeDialog()
  }
  const breakPairing = useMutation(api.tournaments.rounds.breakPairing)

  // Mirrors the backend gate (model/manualPairing.ts): automatic results —
  // a bye, a drop's concession or an automatic DQ loss — are deleted with the pairing, but
  // an entered result refuses the break.
  const hasEnteredResult =
    row.match.matchStatus !== 'upcoming' &&
    row.match.currentResultKind !== 'bye' &&
    row.match.currentResultKind !== 'concession' &&
    row.match.currentResultKind !== 'dq'

  async function handleBreakPairing() {
    try {
      await breakPairing({ matchId: row.match._id })
      toast.success(isBye ? 'Bye removed.' : 'Pairing broken.', {
        description: 'Replace any printed sheets and slips for this round.',
      })
    } catch (error) {
      toast.error(mutationErrorMessage(error, 'Could not break the pairing.'))
    }
  }

  return (
    <>
      <DropdownMenu onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <Button
            ref={trigger}
            type="button"
            variant="outline"
            size="icon"
            aria-label={
              row.match.tableNumber === undefined
                ? 'Manage bye match'
                : `Manage table ${row.match.tableNumber}`
            }
          >
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="w-max"
          // Release the menu's pointer lock before the dialog can close.
          // Otherwise a quick Escape during the menu exit can freeze Pairings.
          style={dialog ? { animationName: 'none' } : undefined}
          onCloseAutoFocus={(event) => {
            if (dialog) event.preventDefault()
          }}
        >
          <DropdownMenuGroup>
            <DropdownMenuItem
              disabled={isBye || !canEnterResults}
              onSelect={() => setDialog('result')}
            >
              <ClipboardPen />
              Enter result
            </DropdownMenuItem>
            {canEnterResults && row.players.length === 2 && !isBye ? (
              <>
                <DropdownMenuItem onSelect={() => setDialog('forfeit')}>
                  <FlagOff />
                  Forfeit
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setDialog('no_show')}>
                  <UserRoundX />
                  No-show
                </DropdownMenuItem>
              </>
            ) : null}
            {canCheckDecks && (
              <DropdownMenuItem onSelect={() => setDialog('decks')}>
                <ScrollText />
                Check decklists
              </DropdownMenuItem>
            )}
            {isPublishedLiveRound ? (
              <DropdownMenuItem
                disabled={!extensionAvailable}
                onSelect={() => setDialog('time')}
              >
                <TimerReset />
                {extensionActionLabel}
              </DropdownMenuItem>
            ) : null}
            <ConductItems live={canEnterResults} open={setDialog} />
            {canChangeStatus && (
              <DropdownMenuItem onSelect={() => setDialog('status')}>
                {row.match.tableEmpty ? <RotateCcw /> : <Flag />}
                {row.match.tableEmpty ? 'Reopen table' : 'Mark table empty'}
              </DropdownMenuItem>
            )}
            {canEditPairings ? (
              <DropdownMenuItem
                variant="destructive"
                disabled={hasEnteredResult}
                onSelect={() => void handleBreakPairing()}
              >
                <Unlink />
                {isBye ? 'Break bye' : 'Break pairing'}
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      {(dialog === 'record' || dialog === 'history') && (
        <ConductDialog
          key={row.match._id}
          mode={dialog}
          tournamentId={row.match.tournamentId}
          pairing={row}
          players={row.players.map((p) => ({
            id: p.playerId,
            name: p.playerName ?? 'Player',
          }))}
          close={closeDialog}
          onCloseAutoFocus={focusTrigger}
        />
      )}
      {(dialog === 'forfeit' || dialog === 'no_show') && canEnterResults ? (
        <AdjudicationDialog
          key={row.match._id}
          target={{ kind: dialog, matchId: row.match._id }}
          onClose={closeDialog}
          onCloseAutoFocus={focusTrigger}
        />
      ) : null}
      {dialog === 'status' && (
        <TableStatusDialog
          row={row}
          onClose={closeDialog}
          onCloseAutoFocus={focusTrigger}
        />
      )}

      {dialog === 'result' ? (
        <EnterResultDialog
          row={row}
          bestOf={bestOf}
          allowDraws={allowDraws}
          open
          onOpenChange={closeDialog}
          onCloseAutoFocus={focusTrigger}
        />
      ) : null}

      {dialog === 'decks' && (
        <DeckCheckDialog
          available={canCheckDecks}
          row={row}
          onClose={closeDialog}
          onCloseAutoFocus={focusTrigger}
        />
      )}

      {dialog === 'time' ? (
        <TimeExtensionDialog
          row={row}
          finished={finished}
          open
          onOpenChange={closeDialog}
          onCloseAutoFocus={focusTrigger}
        />
      ) : null}
    </>
  )
}
