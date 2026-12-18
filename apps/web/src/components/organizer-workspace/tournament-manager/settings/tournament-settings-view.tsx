import { useQuery } from 'convex/react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { EventStaff } from './event-staff'
import { ResultReminders } from './result-reminders'
import { DangerZoneCard } from './danger-zone-card'
import { EntryFeeCard } from './entry-fee-card'
import { EventDetailsCard } from './event-details-card'
import { JoinLinkCard } from './join-link-card'
import { isPreStartLocked } from './is-pre-start-locked'
import { PairingsPublicationCard } from './pairings-publication-card'
import { PayoutCard } from './payout-card'
import { PhaseSettingsCard } from './phase-settings-card'
import { SettingsSkeleton } from './settings-skeleton'
import { TournamentSettingsCard } from './tournament-settings-card'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import { SectionStack } from '@/components/shared/section-stack'
import {
  TournamentLifecycleBadge,
  TournamentVisibilityBadge,
} from '@/components/tournaments'

export function TournamentSettingsView({
  tournamentId,
}: {
  tournamentId: Id<'tournaments'>
}) {
  const setup = useQuery(api.tournaments.lifecycle.getTournamentSetup, {
    tournamentId,
  })

  const registrationOnly = setup?.tournament.format === 'registration only'
  return (
    <section className="flex flex-col gap-4">
      {setup === undefined ? (
        <SettingsSkeleton />
      ) : (
        <>
          <div className="flex items-center gap-2">
            <TournamentLifecycleBadge lifecycle={setup.tournament.lifecycle} />
            <TournamentVisibilityBadge
              visibility={setup.tournament.visibility}
            />
          </div>
          {isPreStartLocked(setup.tournament) ? (
            <p className="rounded-md border bg-muted/50 px-4 py-3 text-sm text-muted-foreground">
              {setup.tournament.lifecycle === 'cancelled'
                ? 'This tournament has been cancelled. Its settings can no longer be changed.'
                : setup.tournament.lifecycle === 'completed'
                  ? registrationOnly
                    ? 'Registration is closed. You can still change visibility and event details.'
                    : 'This tournament is complete. You can still change visibility and event details.'
                  : 'Core settings, phases, audiences and decklist sharing are locked during play. You can still edit visibility and event details. Starting table and automatic release changes apply to future rounds.'}
            </p>
          ) : null}
          <SectionStack>
            <TournamentSettingsCard
              key={setup.tournament._id}
              tournament={setup.tournament}
            />
            {(!registrationOnly ||
              !isPreStartLocked(setup.tournament) ||
              setup.tournament.visibility === 'private') && (
              <JoinLinkCard tournament={setup.tournament} />
            )}
            {!registrationOnly && (
              <>
                <EventStaff key={tournamentId} tournamentId={tournamentId} />
                <EntryFeeCard
                  key={`${setup.tournament._id}-entry-fee`}
                  tournament={setup.tournament}
                />
                <PayoutCard tournament={setup.tournament} />
                <PairingsPublicationCard tournament={setup.tournament} />
                <ResultReminders
                  key={setup.tournament.reminderMinutes ?? 'off'}
                  tournament={setup.tournament}
                />
              </>
            )}
            <EventDetailsCard
              key={`${setup.tournament._id}-details`}
              tournament={setup.tournament}
            />
            {!registrationOnly && (
              <PhaseSettingsCard
                key={setup.phases
                  .map((phase) => `${phase._id}:${phase.updatedAt}`)
                  .join('|')}
                tournament={setup.tournament}
                phases={setup.phases}
              />
            )}
            <DangerZoneCard tournament={setup.tournament} />
          </SectionStack>
        </>
      )}
    </section>
  )
}
