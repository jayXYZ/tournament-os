import type { FunctionReturnType } from 'convex/server'
import type { api } from '@paper-pairings/backend/convex/_generated/api'

// An event as its organizer reads it, with the confirmed count that the
// backend keeps apart from the stored document.
export type ManagedTournament = FunctionReturnType<
  typeof api.tournaments.lifecycle.getTournamentSetup
>['tournament']
export type ManagedConvention = NonNullable<
  FunctionReturnType<typeof api.conventions.lifecycle.getManagedConvention>
>['convention']
