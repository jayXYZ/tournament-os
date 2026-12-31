import { useState } from 'react'
import { useMutation } from 'convex/react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import {
  DEFAULT_PLAYOFF_CUT_PLAYER_COUNT,
  toTournamentCreationPhasePayload,
} from '@paper-pairings/shared/tournament-creation-utils'
import { isPreStartLocked } from './is-pre-start-locked'
import type { FormEvent } from 'react'
import type { TournamentCreationPhaseForm } from '@paper-pairings/shared/tournament-creation-utils'
import type {
  Doc,
  Id,
} from '@paper-pairings/backend/convex/_generated/dataModel'
import { SectionHeader } from '@/components/shared/section-header'
import { TournamentPhaseEditor } from '@/components/tournaments/tournament-phase-editor'
import { Button } from '@/components/ui/button'
import { FieldGroup } from '@/components/ui/field'
import { Spinner } from '@/components/ui/spinner'
import { useBusyAction } from '@/hooks/use-busy-action'

export function PhaseSettingsCard({
  tournament,
  phases,
}: {
  tournament: Doc<'tournaments'>
  phases: Array<Doc<'tournamentPhases'>>
}) {
  const updateTournamentPhases = useMutation(
    api.tournaments.lifecycle.updateTournamentPhases,
  )
  const [phaseForms, setPhaseForms] = useState<
    Array<TournamentCreationPhaseForm>
  >(() =>
    phases.map((phase) => ({
      id: phase._id,
      phaseType: phase.phaseType,
      phaseRoundMode: phase.phaseRoundMode,
      phaseTotalRounds:
        phase.phaseTotalRounds === null ? '3' : String(phase.phaseTotalRounds),
      bestOf: String(phase.bestOf),
      phaseCutoffKind: phase.phaseCutoff?.kind ?? 'none',
      phaseCutoffValue:
        phase.phaseCutoff === null
          ? String(DEFAULT_PLAYOFF_CUT_PLAYER_COUNT)
          : String(
              phase.phaseCutoff.kind === 'top_X_players'
                ? phase.phaseCutoff.playerCount
                : phase.phaseCutoff.matchPoints,
            ),
      powerPairFinalRound: phase.powerPairFinalRound ?? true,
      playerMeeting: phase.playerMeeting ?? false,
      keepDecks: phase.keepDecks ?? false,
    })),
  )
  const { busy, run } = useBusyAction()
  const drafted = tournament.draftStarted === true
  const locked = isPreStartLocked(tournament) || drafted

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    await run(async () => {
      const existingPhaseIds = new Set(phases.map((phase) => phase._id))
      const phasePayloads = toTournamentCreationPhasePayload(
        phaseForms,
        tournament.format,
      )
      await updateTournamentPhases({
        tournamentId: tournament._id,
        phases: phasePayloads.map((phase, index) => {
          const formId = phaseForms[index].id as Id<'tournamentPhases'>
          return existingPhaseIds.has(formId)
            ? { ...phase, phaseId: formId }
            : phase
        }),
      })
      toast.success('Tournament phases saved.')
    }, 'Could not save tournament phases.')
  }

  return (
    <section className="flex flex-col gap-4">
      <SectionHeader
        title="Phase settings"
        description={
          locked
            ? drafted
              ? 'Phase structure is locked once the first draft is seated.'
              : 'Phase structure is locked after tournament play begins.'
            : 'Add, remove, reorder, and configure phases before tournament play begins. Structural changes to a phase with a started player meeting reset its seating.'
        }
      />
      <div>
        <form onSubmit={handleSubmit}>
          <FieldGroup>
            <TournamentPhaseEditor
              disabled={locked || busy}
              format={tournament.format}
              phases={phaseForms}
              onChange={setPhaseForms}
            />
            {!locked && (
              <div className="flex justify-end">
                <Button type="submit" disabled={busy}>
                  {busy ? <Spinner data-icon="inline-start" /> : null}
                  Save phases
                </Button>
              </div>
            )}
          </FieldGroup>
        </form>
      </div>
    </section>
  )
}
