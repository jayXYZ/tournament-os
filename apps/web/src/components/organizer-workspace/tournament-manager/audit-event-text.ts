import { displayPlayerName, formatGameScoreline } from '@paper-pairings/core'
import {
  formatTimeExtension,
  formatTimer,
} from '@paper-pairings/shared/timer-utils'

import type { FunctionReturnType } from 'convex/server'
import type { api } from '@paper-pairings/backend/convex/_generated/api'
import { decklistTag } from '@/components/shared/decklist-window'
import { formatCents } from '@/lib/money'
import { formatTournamentDateShort } from '@/components/tournaments/tournament-display'

export type AuditEventRow = FunctionReturnType<
  typeof api.tournaments.auditLog.listAuditEvents
>['page'][number]

type ResultLine = Extract<
  AuditEventRow['event'],
  { type: 'match_result_reported' }
>['result'][number]

// One sentence per audit event.
export function describeAuditEvent(row: AuditEventRow): string {
  const { event } = row
  const invalidated =
    'voidedAttendance' in event && event.voidedAttendance
      ? ` · ${event.voidedAttendance === 'override' ? 'Override' : 'Check-in'} cleared`
      : ''
  switch (event.type) {
    case 'conduct_updated':
      return 'Updated a private conduct record'
    case 'match_result_recorded':
      return `Recorded ${formatAuditScoreline(event.result)} ${matchLocation(event)}`
    case 'match_result_reported':
      return `Reported ${formatAuditScoreline(event.result)} ${matchLocation(event)}`
    case 'match_conceded':
      return `${displayPlayerName(event.player.playerName)} conceded by dropping: ${formatAuditScoreline(event.result)} ${matchLocation(event)}`
    case 'match_forfeited':
      return `${displayPlayerName(event.player.playerName)} forfeited: ${formatAuditScoreline(event.result)} ${matchLocation(event)}`
    case 'match_no_show': {
      const absent = event.players.map((player) =>
        displayPlayerName(player.playerName),
      )
      // Both absent is a double match loss: nobody won, so there is no
      // scoreline to quote.
      return absent.length === 2
        ? `${absent[0]} and ${absent[1]} were both no-shows · Double loss ${matchLocation(event)}`
        : `${absent[0] ?? 'A player'} was a no-show: ${formatAuditScoreline(event.result)} ${matchLocation(event)}`
    }
    case 'player_registered':
      return `${displayPlayerName(event.player.playerName)} registered for the event`
    case 'registration_requested':
      return `${displayPlayerName(event.player.playerName)} requested to register for the event`
    case 'player_admitted_late': {
      const count = event.missed.roundIds.length
      const rounds = count === 1 ? 'round 1' : `rounds 1–${count}`
      return `Admitted ${displayPlayerName(event.player.playerName)} late by ${event.by} · Missed ${rounds} (0–${event.missed.gameLossesPerRound} each) · ${event.reason}`
    }
    case 'player_enrolled':
      // By email the label is the address the organizer typed (this log is
      // organizer-only), named as such rather than passed off as a name —
      // or, for a re-entered row that kept its name, that name. Whether
      // the entry awaits player details is the roster's to say, not the
      // journal's: a re-entry already named does not.
      return event.by === 'name'
        ? `Added ${displayPlayerName(event.player.playerName)} as a guest`
        : `Enrolled ${event.player.playerName ?? 'a player'} by email`
    case 'player_named':
      return event.previousLabel
        ? `Named ${displayPlayerName(event.player.playerName)} for this event (was ${event.previousLabel})`
        : `Named ${displayPlayerName(event.player.playerName)} for this event`
    case 'decklist_policy_changed':
      return `Set decklist checks for ${event.format} to ${event.enforced ? 'enforced' : 'manual review'}${event.previous ? ` (previously ${event.previous.format}, ${event.previous.enforced ? 'enforced' : 'manual review'})` : ''}`
    case 'decklist_settings_changed': {
      const cutoff = (enabled: boolean, deadline: number | null) =>
        !enabled
          ? 'collection off'
          : deadline === null
            ? 'start of round one'
            : new Date(deadline).toLocaleString()
      return `Changed the decklist cutoff from ${cutoff(event.wasEnabled, event.previous)} to ${cutoff(event.enabled, event.deadline)}${event.enabled ? ` (${event.format}, ${event.enforced ? 'enforced' : 'manual review'})` : ''}`
    }
    case 'check_in_setting_changed':
      return event.enabled
        ? 'Enabled player check-in'
        : 'Turned off player check-in'
    case 'attendance_changed': {
      const player = `${displayPlayerName(event.player.playerName)} ${decklistTag(event.player.registrationId)}`
      if (!event.decision)
        return `Undid ${event.previous?.kind === 'override' ? 'override' : 'check-in'} for ${player}`
      if (event.decision.kind === 'checked_in')
        return `Checked in ${player}${event.previous ? ' (replaced override)' : ''}`
      return `${event.previous?.kind === 'override' ? 'Updated override for' : 'Included without check-in'} ${player} — ${event.decision.reason}`
    }
    case 'decklist_exception':
      return `${event.removed ? 'Removed' : 'Recorded'} a ${event.exception} decklist exception for ${displayPlayerName(event.player.playerName)} ${decklistTag(event.player.registrationId)}`
    case 'decklist_submitted': {
      const player = `${displayPlayerName(event.player.playerName)} ${decklistTag(event.player.registrationId)}`
      const { verdict } = event
      const details = `${event.maindeckCardCount} main / ${event.sideboardCardCount} sideboard · revision ${verdict.revision} · ${verdict.format} · ${verdict.status} · ${verdict.enforceDecklistLegality ? 'enforcement on' : 'manual review'}`
      return event.correctionReason
        ? `Corrected ${player}’s decklist (${details}) — ${event.correctionReason}`
        : `${player} ${event.isUpdate ? 'updated' : 'submitted'} their decklist (${details})`
    }
    case 'session_created':
      return `Created ${event.tournamentName} with ${event.playerCount} players`
    case 'player_seated':
      return `${displayPlayerName(event.player.playerName)} got a seat from the line`
    case 'check_in_missed':
      return `${displayPlayerName(event.player.playerName)} didn't check in on time and lost their seat`
    case 'registration_cancelled':
      return row.actorRole === 'organizer'
        ? `Cancelled ${displayPlayerName(event.player.playerName)}'s registration${invalidated}`
        : row.actorRole === 'system'
          ? `${displayPlayerName(event.player.playerName)}'s registration was cancelled${invalidated}`
          : `${displayPlayerName(event.player.playerName)} cancelled their registration${invalidated}`
    case 'registration_approved':
      // previousEntryStatus says which decision the approval was — see the
      // audit event validator.
      return event.previousEntryStatus === 'waitlisted'
        ? `Promoted ${displayPlayerName(event.player.playerName)} from the waitlist`
        : event.previousEntryStatus === 'rejected'
          ? `Reversed ${displayPlayerName(event.player.playerName)}'s rejection and confirmed their registration`
          : `Approved ${displayPlayerName(event.player.playerName)}'s registration`
    case 'registration_rejected':
      return event.previousEntryStatus === 'confirmed'
        ? `Removed ${displayPlayerName(event.player.playerName)} from the event and barred re-entry${invalidated}`
        : event.previousEntryStatus === 'cancelled'
          ? `Barred ${displayPlayerName(event.player.playerName)} from re-entering the event`
          : `Declined ${displayPlayerName(event.player.playerName)}'s registration`
    case 'registration_waitlisted':
      return `Moved ${displayPlayerName(event.player.playerName)}'s registration to the waitlist`
    case 'player_dropped':
      return row.actorRole === 'organizer'
        ? `Dropped ${displayPlayerName(event.player.playerName)} from the event${invalidated}`
        : `${displayPlayerName(event.player.playerName)} dropped from the event${invalidated}`
    case 'player_disqualified':
      return `Disqualified ${displayPlayerName(event.player.playerName)}: ${event.reason}${invalidated}`
    case 'match_lost_to_disqualification':
      return `${displayPlayerName(event.player.playerName)} lost by disqualification: ${formatAuditScoreline(event.result)} ${matchLocation(event)}`
    case 'player_reinstated':
      return `Reinstated ${displayPlayerName(event.player.playerName)}`
    case 'tournament_published':
      return 'Published the tournament'
    case 'player_meeting_started':
      return `Started the phase ${event.phaseOrder} player meeting with ${event.playerCount} players seated`
    case 'draft_started':
      return `${event.phaseOrder === 1 ? 'Started the tournament and seated' : 'Seated'} the phase ${event.phaseOrder} draft with ${event.playerCount} players in ${event.podCount} ${event.podCount === 1 ? 'pod' : 'pods'}`
    case 'deck_building_started':
      return `Started phase ${event.phaseOrder} deck building (${formatTimer(event.durationMs)})`
    case 'draft_undone':
      return `Undid the phase ${event.phaseOrder} draft`
    case 'build_duration_changed':
      return event.previousDurationMs === null
        ? `Set the deck building length to ${formatTimer(event.durationMs)}`
        : `Changed the deck building length from ${formatTimer(event.previousDurationMs)} to ${formatTimer(event.durationMs)}`
    case 'tournament_started':
      return `Started the tournament with ${event.playerCount} players and paired round 1`
    case 'round_started':
      return `Paired round ${event.roundNumber} with ${event.playerCount} players`
    case 'pairings_published':
      return `Published round ${event.roundNumber} pairings to players`
    case 'reminder_schedule_changed':
      return event.minutes === null
        ? 'Disabled result reminders'
        : `Set result reminders to ${event.minutes} minutes after each table’s deadline`
    case 'round_duration_changed':
      return event.previousDurationMs === null
        ? `Set the default round length to ${formatTimer(event.durationMs)}`
        : `Changed the default round length from ${formatTimer(event.previousDurationMs)} to ${formatTimer(event.durationMs)}`
    case 'round_timer_changed':
      return describeTimerChange(event)
    case 'table_changed':
      return event.swappedMatchId
        ? `Swapped tables ${event.from} and ${event.to} in round ${event.roundNumber}`
        : `Moved table ${event.from} to ${event.to} in round ${event.roundNumber}`
    case 'table_status_changed': {
      const action = event.empty
        ? `Marked table ${event.tableNumber} empty`
        : `Reopened table ${event.tableNumber}`
      return `${action} in round ${event.roundNumber}${event.note ? ` — ${event.note}` : ''}`
    }
    case 'match_time_extension_changed':
      return describeExtensionChange(event)
    case 'pairing_broken':
      return event.wasBye
        ? `Broke ${displayPlayerName(event.players.at(0)?.playerName)}'s bye ${matchLocation({ roundNumber: event.roundNumber, tableNumber: event.tableNumber })}`
        : `Broke the ${formatPairingPlayers(event.players)} pairing ${matchLocation({ roundNumber: event.roundNumber, tableNumber: event.tableNumber })}`
    case 'pairing_created':
      return event.isBye
        ? `Awarded ${displayPlayerName(event.players.at(0)?.playerName)} a bye ${matchLocation({ roundNumber: event.roundNumber, tableNumber: event.tableNumber })}`
        : `Paired ${formatPairingPlayers(event.players)} ${matchLocation({ roundNumber: event.roundNumber, tableNumber: event.tableNumber })}`
    case 'round_completed':
      return `Completed round ${event.roundNumber}`
    case 'standings_released':
      return event.final
        ? 'Released final standings'
        : `Released standings after round ${event.roundNumber}`
    case 'round_rewound':
      return event.reopenedRoundNumber === null
        ? `Unpublished round ${event.removedRoundNumber} pairings`
        : `Unpublished round ${event.removedRoundNumber} pairings and reopened round ${event.reopenedRoundNumber}`
    case 'registration_closed':
      return 'Closed registration'
    case 'registration_changed':
      return event.opensAt !== undefined
        ? `Set registration to open ${formatTournamentDateShort(event.opensAt)}`
        : event.registration === 'open'
          ? 'Opened registration'
          : 'Closed registration'
    case 'roster_exported':
      return `Exported roster (${event.count} confirmed)`
    case 'tournament_completed':
      return 'Completed the tournament'
    case 'tournament_cancelled':
      return 'Cancelled the tournament'
    case 'payment_authorized':
      return `${displayPlayerName(event.player.playerName)}'s card is on hold for ${formatCents(event.totalCents)} until play starts`
    case 'hold_released':
      return `Ended the hold on ${displayPlayerName(event.player.playerName)}'s card`
    case 'payment_completed':
      return `${displayPlayerName(event.player.playerName)}'s entry payment of ${formatCents(event.totalCents)} completed`
    case 'payment_failed':
      return `${displayPlayerName(event.player.playerName)}'s entry payment failed`
    case 'payment_expired':
      return `${displayPlayerName(event.player.playerName)}'s checkout expired unpaid`
    case 'payment_requested':
      return `Approved ${displayPlayerName(event.player.playerName)}'s application and requested the ${formatCents(event.totalCents)} entry payment`
    case 'refund_issued':
      return `Refunded ${formatCents(event.amountCents)} to ${displayPlayerName(event.player.playerName)} (${describeRefundReason(event.reason)}${event.kind === 'entry_only' ? ', entry cost only' : ''})`
    case 'refund_stalled':
      return `Refund of ${formatCents(event.amountCents)} to ${displayPlayerName(event.player.playerName)} could not be confirmed — check its status from the payout settings`
    case 'refund_failed':
      return `Refund of ${formatCents(event.amountCents)} to ${displayPlayerName(event.player.playerName)} failed — Stripe returned nothing`
    case 'payment_activity':
      return 'Payment activity · Details available to owners and admins'
    case 'payout_sent':
      return `Paid out ${formatCents(event.netCents)} in entry fees to the organization`
    case 'payout_failed':
      return 'The entry-fee payout failed — needs attention'
    case 'order_disputed':
      return `${displayPlayerName(event.player.playerName)}'s entry payment was disputed — excluded from the payout`
  }
}

function describeRefundReason(
  reason:
    | 'player_cancel'
    | 'organizer_remove'
    | 'tournament_cancelled'
    | 'convention_cancelled'
    | 'seat_unavailable',
) {
  switch (reason) {
    case 'player_cancel':
      return 'player unregistered'
    case 'organizer_remove':
      return 'removed by organizer'
    case 'tournament_cancelled':
      return 'tournament cancelled'
    // Never emitted into a tournament's log (the reason belongs to badge
    // refunds), but the shared validator admits it, so describe it honestly.
    case 'convention_cancelled':
      return 'convention cancelled'
    case 'seat_unavailable':
      return 'no seat available'
  }
}

type TimerChange = Extract<
  AuditEventRow['event'],
  { type: 'round_timer_changed' }
>

// The control and, where it says something, the timer it left behind: the
// length a start set, the time a pause froze, the time an adjustment moved.
function describeTimerChange({ operation, previousTimer, timer }: TimerChange) {
  // Only the deck building clock runs without a round.
  const named = timer ?? previousTimer
  const clock = named && !named.roundId ? 'deck building timer' : 'round timer'
  switch (operation) {
    case 'started':
      return `${previousTimer ? 'Restarted' : 'Started'} the ${clock}${timer ? ` (${formatTimer(timer.durationMs)})` : ''}`
    case 'paused':
      if (timer?.kind !== 'paused') {
        return `Paused the ${clock}`
      }
      return timer.remainingMs < 0
        ? `Paused the ${clock} in overtime (${formatTimer(timer.remainingMs)})`
        : `Paused the ${clock} with ${formatTimer(timer.remainingMs)} left`
    case 'resumed':
      return `Resumed the ${clock}`
    case 'adjusted': {
      const deltaMs = timerShiftMs(previousTimer, timer)
      return deltaMs === 0
        ? `Adjusted the ${clock}`
        : `${deltaMs > 0 ? 'Added' : 'Took'} ${formatTimer(Math.abs(deltaMs))} ${deltaMs > 0 ? 'to' : 'off'} the ${clock}`
    }
    case 'cleared':
      return `Cleared the ${clock}`
  }
}

// How far an adjustment moved the clock, read off the anchor it shifted
// (endsAt while running, remainingMs while paused).
function timerShiftMs(
  before: TimerChange['previousTimer'],
  after: TimerChange['timer'],
) {
  if (before?.kind === 'running' && after?.kind === 'running') {
    return after.endsAt - before.endsAt
  }
  if (before?.kind === 'paused' && after?.kind === 'paused') {
    return after.remainingMs - before.remainingMs
  }
  return 0
}

type ExtensionChange = Extract<
  AuditEventRow['event'],
  { type: 'match_time_extension_changed' }
>

// Grant, change, or removal of one match's time extension, read off which
// side of the change is null.
function describeExtensionChange(event: ExtensionChange) {
  const players = formatPairingPlayers(event.players)
  const location = matchLocation(event)
  const reason = event.reason ? ` — ${event.reason}` : ''
  if (event.extensionMs === null) {
    return `Removed the time extension for ${players} ${location}`
  }
  const amount = formatTimeExtension(event.extensionMs)
  // Same amount on both sides is an edit to the reason alone.
  if (event.previousExtensionMs === event.extensionMs) {
    return event.reason
      ? `Updated the reason for ${players}'s ${amount} time extension ${location}${reason}`
      : `Cleared the reason for ${players}'s ${amount} time extension ${location}`
  }
  return event.previousExtensionMs === null
    ? `Granted ${players} a ${amount} time extension ${location}${reason}`
    : `Changed the time extension for ${players} from ${formatTimeExtension(event.previousExtensionMs)} to ${amount} ${location}${reason}`
}

function formatPairingPlayers(players: Array<{ playerName: string | null }>) {
  return players
    .map((player) => displayPlayerName(player.playerName))
    .join(' vs. ')
}

function matchLocation(event: {
  roundNumber: number
  tableNumber: number | null
}) {
  return event.tableNumber === null
    ? `(round ${event.roundNumber})`
    : `(round ${event.roundNumber}, table ${event.tableNumber})`
}

export function formatAuditScoreline(lines: Array<ResultLine>) {
  const first = lines.at(0)
  const second = lines.at(1)
  if (!first || !second) {
    return 'a match result'
  }
  // A played 0–0–0 is invalid. In the staff journal the only such
  // two-seat result is a double no-show, including a superseded award.
  if (first.gameWins === 0 && second.gameWins === 0 && first.gameDraws === 0)
    return 'Double loss'
  const scoreline = formatGameScoreline(
    first.gameWins,
    second.gameWins,
    first.gameDraws,
  )
  return `${displayPlayerName(first.playerName)} ${scoreline} ${displayPlayerName(second.playerName)}`
}

export function formatAuditTimestamp(creationTime: number) {
  return new Date(creationTime).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  })
}
