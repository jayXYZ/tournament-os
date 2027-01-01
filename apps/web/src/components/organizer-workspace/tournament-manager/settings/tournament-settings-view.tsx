import { Link } from '@tanstack/react-router'
import { useQuery } from 'convex/react'
import { ExternalLink } from 'lucide-react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { CopyTournamentDialog } from '../copy-tournament-dialog'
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
import { SessionsCard } from './sessions-card'
import { SettingsSkeleton } from './settings-skeleton'
import { TournamentSettingsCard } from './tournament-settings-card'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import { Button } from '@/components/ui/button'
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
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-semibold tracking-tight">
                Settings
              </h1>
              <TournamentLifecycleBadge
                lifecycle={setup.tournament.lifecycle}
                draftStarted={setup.tournament.draftStarted}
              />
              <TournamentVisibilityBadge
                visibility={setup.tournament.visibility}
              />
            </div>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
              <div className="flex flex-wrap gap-2">
                <CopyTournamentDialog
                  key={tournamentId}
                  tournamentId={tournamentId}
                />
                <Button asChild type="button" variant="outline">
                  <Link
                    to="/tournaments/$tournamentId"
                    params={{ tournamentId: setup.tournament.publicCode }}
                    target="_blank"
                    rel="noreferrer"
                  >
                    View public page
                    <ExternalLink data-icon="inline-end" />
                  </Link>
                </Button>
              </div>
              <nav
                aria-label="Jump to settings"
                className="flex flex-wrap gap-1"
              >
                <Jump id="event-page" label="Event page" />
                {!registrationOnly && (
                  <>
                    <Jump id="competition" label="Rounds" />
                    <Jump id="fees" label="Payments" />
                  </>
                )}
                <Jump id="danger" label="Danger zone" />
              </nav>
            </div>
          </div>
          {isPreStartLocked(setup.tournament) ? (
            <p className="rounded-md border bg-muted/50 px-4 py-3 text-sm text-muted-foreground">
              {setup.tournament.lifecycle === 'cancelled'
                ? 'This tournament has been cancelled. Its settings can no longer be changed.'
                : setup.tournament.lifecycle === 'completed'
                  ? registrationOnly
                    ? 'Registration is closed. You can still change visibility and event details.'
                    : 'This tournament is complete. You can still change visibility and event details.'
                  : 'During play, you can edit visibility and event details. Changes to starting tables and pairing publication apply to future rounds.'}
            </p>
          ) : null}
          <SectionStack>
            <TournamentSettingsCard
              key={setup.tournament._id}
              tournament={setup.tournament}
            />
            {!registrationOnly && (
              <SessionsCard tournament={setup.tournament} />
            )}
            <SectionStack id="event-page" tabIndex={-1} className="scroll-mt-4">
              {(!registrationOnly ||
                !isPreStartLocked(setup.tournament) ||
                setup.tournament.visibility === 'private') && (
                <JoinLinkCard tournament={setup.tournament} />
              )}
              <EventDetailsCard
                key={`${setup.tournament._id}-details`}
                tournament={setup.tournament}
              />
              {!registrationOnly && (
                <EventStaff key={tournamentId} tournamentId={tournamentId} />
              )}
            </SectionStack>
            {!registrationOnly && (
              <>
                <SectionStack
                  id="competition"
                  tabIndex={-1}
                  className="scroll-mt-4"
                >
                  <PhaseSettingsCard
                    key={setup.phases
                      .map((phase) => `${phase._id}:${phase.updatedAt}`)
                      .join('|')}
                    tournament={setup.tournament}
                    phases={setup.phases}
                  />
                  <PairingsPublicationCard tournament={setup.tournament} />
                  <ResultReminders
                    key={setup.tournament.reminderMinutes ?? 'off'}
                    tournament={setup.tournament}
                  />
                </SectionStack>
                <SectionStack id="fees" tabIndex={-1} className="scroll-mt-4">
                  <EntryFeeCard
                    key={setup.tournament._id}
                    tournament={setup.tournament}
                  />
                  <PayoutCard tournament={setup.tournament} />
                </SectionStack>
              </>
            )}
            <div id="danger" tabIndex={-1} className="scroll-mt-4">
              <DangerZoneCard tournament={setup.tournament} />
            </div>
          </SectionStack>
        </>
      )}
    </section>
  )
}

function Jump({ id, label }: { id: string; label: string }) {
  return (
    <Button
      type="button"
      variant="secondary"
      onClick={() => {
        const target = document.getElementById(id)
        target?.focus({ preventScroll: true })
        target?.scrollIntoView({ block: 'start' })
      }}
    >
      {label}
    </Button>
  )
}
