# Event audit policy

The event journal (`tournamentAuditEvents`, `conventionAuditEvents`) records
participation, played and awarded results, lifecycle transitions, explicit
pairings publication, manual table moves, empty table decisions, organizer
timer changes and money outcomes. The domain operation appends its event in the same mutation
as the change. The write and its event always land together.
Failed writes and idempotent no-ops append nothing.

The [delivery outbox](outbox.md) records separate facts in the same mutation.
The journal's historical `round_started` marks pairing generation. In the
outbox, `round_started` means the first clock start. Only a live publication
can alert players. Provider attempts and diagnostics stay out of the journal.
Organization invitations and personal invitations are silent in the journal. The outbox
stores invitation IDs and operations, never recipient addresses or links.

Assigning or revoking [visiting staff](event-staff.md) records the organizer,
target account and name, role, assignment ID and action in the tournament
journal. Codes and links stay out. Automatic retirement belongs to the event
closing or cleanup operation. A visiting judge's extension and a visiting
scorekeeper's score record their account, name and actual role. The result
revision also records the scorekeeper's account and role. Visitors cannot
read the journal. Organization Staff can see visiting staff names and
roles in the journal. Only Owners and Admins can open the assignment list
and change access.

Owners and Admins can read the full journal. Staff see a generic payment
activity entry for payouts, disputed orders and stalled or failed refunds.
Registration payments and refunds issued under the event policy remain
visible for roster management. Staff can still filter roster entries by
payment status, including disputed payments. The journal withholds the
details of the dispute. Both views preserve the same timeline.

This is an event history for organizers, not an organization security log:

- **Configuration is silent except for decklist collection and check-in changes.** Setup, details, phases, visibility,
  publication audiences, decklist sharing time, automatic pairing release,
  starting table, ticket types, and invite-link administration change how an
  event is set up, not what happened in it. Tournament and convention invite
  links are also secrets the journal must never copy.
- **Hard deletion leaves no record.** Deleting an event purges its rows and
  its journal together. Tournament deletion requires a test event or an
  unpublished event with no enrolled players (`requireTournamentDeletable`);
  other tournaments must be cancelled, preserving their history. Convention
  deletion requires a test convention or one with no badge registrations
  or orders. Pending and cancelled badges count, including free ones.
  Completion and cancellation preserve the journal and roster for staff.
  Eligible deletions detach child tournaments. Both event kinds require
  `requireEventPaymentsSettled` before deletion.
- **One event per operation.** Side effects an operation performs on the
  way are part of its own event rather than separate rows: timer cleanup on
  round completion, rewind, and cancellation; auto-publication at pairing
  time and the publish-on-complete safety net; a mid-round drop's concession
  (logged as `match_conceded` right after `player_dropped`, because it is a
  result); the start/cancel sweep withdrawing pending entries whose order
  never opened Checkout.

Marking or reopening an empty table records the actor, time, match, round,
table number, action and optional staff note. The note stays in the organizer
journal. A result, rewind or cancellation retires the live flag as part of
that operation and preserves the original history. Only staff reopening a
table records a reopen action. Routine in-person judge calls have no entry.

Event payloads are defined once, in `tournamentAuditEventValidator` /
`conventionAuditEventValidator` (`packages/backend/convex/validators.ts`).
Player references are built only through `model/auditLog.ts`
(`auditPlayerRef`, `auditPlayerRefForUser`, `auditPlayerRefForStamp`,
`auditMatchPlayerRefs`), which stamp the organizer label at append time.
Match references read each player's entry for the account's current real
name and fall back to the name on the seat.

A Late Entry preview, cancellation of the form or a stale confirmation
creates no journal entry. The original admission record survives a rewind.
Read it alongside `round_rewound` to distinguish removed losses from those
that still count. Each missed round is identified by its position starting
at round one and its original round ID, even if the organizer pairs the
same round number again. The reason stays in the organizer journal.

Forfeits and no-shows record the award, affected players, result revision,
prior result and original reporter when present. A no-show identifies each
drop and the roster records it separately. A disqualification records the
previous status, any cleared attendance, a required private reason and the
current match and revision when available. Only a newly awarded loss adds
a separate match event. For a standalone DQ the reason stays in the organizer
journal, outside results, player history and print. A DQ issued with a formal
ruling keeps its reason only in private conduct history. Rewind preserves the journal even when
it removes the automatic loss. Review, cancellation and rejected stale
decisions write nothing. These actions require no separate conduct record.

## Tournament entry points

| Module        | Mutations                                                                                                                           | Policy / owner                                                                                                                                                                                                                                      |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| lifecycle     | createRegistrationEvent, createTournament, createTournamentWithPhases                                                               | Silent draft creation. A decklist settings change can precede publication.                                                                                                                                                                          |
| lifecycle     | cloneTournament                                                                                                                     | The new journal records disabled decklist enforcement and explicit decklist deadlines. Other inherited settings, including check-in and reminders, are silent. A child attachment appears in the convention journal.                                |
| series        | addTimes                                                                                                                            | Each new journal records disabled decklist enforcement, its decklist deadline and, if the event is published, its own publication. Other copied settings are silent. A child attachment appears in the convention journal.                          |
| lifecycle     | updateTournamentSetup, updateTournamentDetails, updateTournamentPhases, updateTournamentVisibility, updatePairingsAutoPublish       | Silent configuration except for `decklist_settings_changed`, which records collection toggles and both cutoffs including removals.                                                                                                                  |
| lifecycle     | setStartingTable                                                                                                                    | Silent configuration for future draws.                                                                                                                                                                                                              |
| lifecycle     | continueRegistrationStartDateSync                                                                                                   | Silent continuation of a configuration denormalization.                                                                                                                                                                                             |
| lifecycle     | publishTournament, cancelTournament, completeTournament                                                                             | model/progression: `tournament_published` (plus `registration_changed` when registration stays closed), `tournament_cancelled` (clears the timer, schedules the money sweeps), `tournament_completed` (schedules the payout).                       |
| lifecycle     | setRegistration, openScheduledRegistration                                                                                          | model/registrationState records `registration_changed` with the new state and any opening time. The scheduled job has no actor. An unchanged choice writes nothing. Starting or undoing play closes registration under its own event.               |
| lifecycle     | closeRegistration                                                                                                                   | model/progression records `registration_closed` and schedules entry archival. No payout or result is created.                                                                                                                                       |
| registrations | exportRoster                                                                                                                        | model/roster records `roster_exported` with the actor and confirmed count when it generates a [registration-only CSV](registration-only.md). The journal omits file contents.                                                                       |
| lifecycle     | deleteTournament, continueDeleteTournament                                                                                          | Silent purge of operational data and the journal, refused unless the event is a test event or unpublished with no entries, then after the payment-settlement check. The interim cancel-and-hide is part of the purge, not a `tournament_cancelled`. |
| rounds        | startTournament, generateNextRound, completeRound, rewindLatestRound                                                                | model/progression: `tournament_started`, `round_started` (the created round's stored number), `round_completed`, `round_rewound`. Auto-publication and timer cleanup are part of these events.                                                      |
| rounds        | releaseStandings                                                                                                                    | model/publicResults records `standings_released` with actor, round and final status on each staff approval, including replacements.                                                                                                                 |
| rounds        | publishPairings                                                                                                                     | model/progression: `pairings_published` with actor and round number, once; publishing already-public pairings appends nothing.                                                                                                                      |
| rounds        | breakPairing, pairPlayers, assignBye                                                                                                | model/manualPairing: `pairing_broken`, `pairing_created`.                                                                                                                                                                                           |
| rounds        | changeTable                                                                                                                         | `table_changed` records the round, original and destination numbers, match ID and any swapped match ID in one entry. Held changes create no player notifications.                                                                                   |
| rounds        | setTableEmpty                                                                                                                       | model/tournaments: `table_status_changed` on each explicit mark or reopen.                                                                                                                                                                          |
| conduct       | record, correct, history, priorEvents, awards, purgeExpired                                                                         | See [private conduct history](#private-conduct-history). Only record and correct append a general journal reference.                                                                                                                                |
| adjudication  | record                                                                                                                              | model/adjudication and model/matchResults record `match_forfeited`, `match_no_show` (plus each `player_dropped`) or `player_disqualified` (plus `match_lost_to_disqualification` for an unresolved pairing).                                        |
| rounds        | recordMatchResult                                                                                                                   | model/matchResults: `match_result_recorded` with the result it replaced.                                                                                                                                                                            |
| registrations | setFixedTable                                                                                                                       | Silent staff configuration. Store only the current requested number on the registration. Held table moves update the sheet revision.                                                                                                                |
| registrations | setCheckInEnabled, setAttendance                                                                                                    | model/attendance records `check_in_setting_changed` and `attendance_changed` with the entrant, previous decision, new decision and override reasons. Cancellation, rejection and drop events identify any cleared check-in or override.             |
| registrations | registerSelf                                                                                                                        | model/roster `registerEntry`: `player_registered` or, under approval, `registration_requested`.                                                                                                                                                     |
| registrations | cancelMyRegistration, dropRegistration, reinstateRegistration                                                                       | model/roster: `registration_cancelled`, `player_dropped` (+ `match_conceded` from model/matchResults mid-round), `player_reinstated` (or `payment_requested` when a paid restore needs a new payment).                                              |
| registrations | approveRegistration, rejectRegistration, waitlistRegistration                                                                       | model/roster review verbs: `registration_approved` (or `payment_requested` on a paid event), `registration_rejected`, `registration_waitlisted`.                                                                                                    |
| registrations | admitLatePlayer                                                                                                                     | F8 records one `player_admitted_late` event with actor, time, player, enrollment method, reason, ordered round IDs and game losses per round. The override leaves attendance and payment records alone.                                             |
| registrations | enrollPlayer, addGuest, continueAsGuest                                                                                             | model/roster enrollment: `player_enrolled` (`by: "email"`, labelled by the enrollment email until the entry has a name, or `by: "name"`), `player_named` with the label it replaced.                                                                |
| player        | reportMyMatchResult, dropSelf                                                                                                       | model/matchResults `match_result_reported`; model/roster `player_dropped` (+ `match_conceded`).                                                                                                                                                     |
| playerMeeting | startPlayerMeeting                                                                                                                  | model/progression: `player_meeting_started`.                                                                                                                                                                                                        |
| draft         | startDraft, startDeckBuilding, undoDraft                                                                                            | model/progression: `draft_started`, `deck_building_started`, `draft_undone`.                                                                                                                                                                        |
| decklists     | submitMyDecklist, correctDecklist, setDecklistException                                                                             | model/decklists: `decklist_submitted` records card counts, update status and the reason for staff corrections. `decklist_exception` records guest or paper exceptions and their removal.                                                            |
| timer         | setRoundDuration                                                                                                                    | model/timer: `round_duration_changed` with the old and new default, only when the value changes.                                                                                                                                                    |
| timer         | setBuildDuration                                                                                                                    | model/timer: `build_duration_changed` with the old and new length, only when the value changes.                                                                                                                                                     |
| timer         | startTimer, pauseTimer, resumeTimer, adjustTimer, clearTimer                                                                        | model/timer: `round_timer_changed` with the operation and the stored timer before and after. Clearing an absent timer appends nothing.                                                                                                              |
| timer         | setMatchTimeExtension, clearMatchTimeExtension                                                                                      | model/timer: `match_time_extension_changed` with the match's round, table, players, the extension before and after (null where none), and the reason. Re-saving the same value or clearing an absent extension appends nothing.                     |
| invites       | createInviteLink, regenerateInviteLink, disableInviteLink                                                                           | Silent access-link administration; join secrets never enter the journal.                                                                                                                                                                            |
| testing       | createTestTournament, seedTestPlayers, generateTestRoundResults, advanceTestRound, resetTestTournament, continueResetTestTournament | Synthetic test administration is silent: an auto-started test event is never published or `tournament_started`, and simulated results log nothing. advanceTestRound runs the organizer's `advance` and keeps its events. Reset purges the journal.  |

## Private conduct history

The conduct module records only explicit formal decisions. Its `record` and
`correct` mutations append a private revision and a `conduct_updated` journal
entry with the actor, time and an opaque revision reference. The general
journal omits the subject, classification, ruling, remedy and correction
reason. A void ends that revision chain. To change the subject, void the
record and file another during play. After completion or cancellation, staff can amend
or void an inaccurate ruling with a reason, but cannot issue a new one.

For a new match loss or DQ, the same mutation applies the reviewed
adjudication and stores its journal ID and any result revision ID. The
competitive journal uses a generic DQ reason for these decisions. Linking
a standalone forfeit, no-show or DQ keeps the existing competitive history
unchanged. The `awards` picker reads a bounded page of competitive activity.
It omits reasons. Each absent player in a double no-show can link the
decision once. A DQ and its optional automatic loss share one link. A
correction or void leaves the link in place. History compares the linked
revision with the current score and keeps the original table after rewind.

Active Owners, Admins and Staff can review and correct a registration’s
records in a tournament they manage even after cancellation following a
rewind. Only a confirmed registration can open history from other events
or receive new rulings. Each explicit `history` page and `priorEvents`
directory lookup, even an empty page, appends a private `conductAccess` row
with the actor, time, organization, Participant, event, registration and
scope. The directory includes other tournaments of that organization,
including convention children. A Claim moves one `conductSubjects` pointer
per registration. Historical access records keep the identity at access.
The reactive session check reads no private revisions and writes no audit.
Client dialogs discard private details when access ends.

**Draft for test data only.** Confirm scope and duration before using real
records. Completion and cancellation start a 12-month UTC retention period
(February 29 expires February 28). History reads and edits stop at the
deadline. An hourly job starts `purgeExpired`, which deletes at most 64
private rows per transaction and schedules continuation until drained.
Hard deletion and test reset include the same private tables. Scheduled
expiry leaves the journal references, competitive results and placements
intact. The private tables require no backfill.

## Payments entry points (both event kinds)

| Module   | Mutations/actions                                                                                                                                                                                                                       | Policy / owner                                                                                                                                                                                                                                                                                    |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| checkout | createEntryCheckout, createBadgeCheckout, beginEntryCheckout, beginBadgeCheckout, attachCheckoutSession, expireAbandonedSession                                                                                                         | Silent attempt/session bookkeeping: these reserve no seat and are not payment outcomes.                                                                                                                                                                                                           |
| connect  | beginStripeOnboarding, recordStripeAccountCreated, beginStripeStatusRefresh, recordStripeAccountStatus, recordStripeAccountStatusByAccountId, beginStripeDashboardLink, createOnboardingLink, createDashboardLink, refreshAccountStatus | Organization-level provider setup; outside any event journal.                                                                                                                                                                                                                                     |
| webhooks | handleCheckoutCompleted, handleCheckoutExpired, handleAsyncPaymentFailed, handleDisputeCreated                                                                                                                                          | `payment_completed` (+ `player_registered`/`badge_registered`, or `refund_issued` when the seat is gone), `payment_expired`, `payment_failed`, `order_disputed`. A direct registration's withdrawn pending entry is part of the expiry/failure line. Duplicate or obsolete deliveries are silent. |
| fees     | checkChargeFee, beginChargeFeeCheck, finishChargeFeeCheck                                                                                                                                                                               | Silent. The verified fee observation stays on the order and has no effect on settlement or admission.                                                                                                                                                                                             |
| refunds  | closeOpenOrdersSweep                                                                                                                                                                                                                    | Closes open orders and withdraws the pending entries behind them. Logs `payment_expired` only for an order with a live Checkout session; an order that never opened Checkout closes under the enclosing start/cancel event.                                                                       |
| refunds  | cancelEventPaymentsSweep                                                                                                                                                                                                                | Each refund decision logs `refund_issued` through `queueRefund`, once per refund, never once per batch continuation.                                                                                                                                                                              |
| refunds  | beginRefundExecution, executeRefund, guardRefundExecution                                                                                                                                                                               | Provider attempts are silent; parking an uncertain outcome through `parkRefund` records one `refund_stalled` event.                                                                                                                                                                               |
| refunds  | markRefundResult, handleRefundEvent, checkRefundStatus, beginRefundStatusCheck                                                                                                                                                          | Status-check reads and authorization are silent. The shared outcome path records `refund_failed` on failure or `refund_stalled` when execution becomes uncertain. Successful reconciliation uses the already-recorded `refund_issued` decision; duplicate callbacks are silent.                   |
| payouts  | startPayoutSweep, sumAbsorbedFeesBatch, enumeratePayoutBatch                                                                                                                                                                            | Completion of a paid event schedules the sweep. Fee totals, transfer rows and blocks for a missing account or unsettled refund are silent.                                                                                                                                                        |
| payouts  | sendTransfers, beginSendBatch, claimTransferForDispatch, recordTransferSent, recordTransferFailure, recordTransferUnresolved                                                                                                            | Capability checks, transfer attempts, lookups, exclusions and individual transfer results are silent. The dispute webhook records `order_disputed` separately when it finds the registration.                                                                                                     |
| payouts  | recordSendBatchInterrupted, guardSendBatch, markPayoutBlocked                                                                                                                                                                           | Rescheduling is silent. Inactive transfer capability, repeated send interruptions or interrupted retry preparation can block the payout without a journal entry.                                                                                                                                  |
| payouts  | finishSendBatch                                                                                                                                                                                                                         | Advances the send stage. Only a payout outcome can add a journal entry (see below).                                                                                                                                                                                                               |
| payouts  | retryPayout, beginPayoutRetry, continuePayoutRetry                                                                                                                                                                                      | An Owner or Admin can retry a blocked or failed payout. Restarting the sweep and preparing transfer rows are silent. The last preparation page can also settle the payout.                                                                                                                        |

In [payments/payouts.ts](../packages/backend/convex/payments/payouts.ts),
`finishSendBatch` and the retry helper `prepareRetryBatch` both call
`advanceSendStage`. It schedules another batch if transfers remain queued.
Otherwise, `finishSendStage` applies the first matching rule below.

1. If any failed transfers have attempts left, requeue a batch of them.
   Automatic retries are silent.
2. If any transfer still needs attention (`needs_attention`), block the
   payout without a journal entry, even if other transfers exhausted their retries.
3. If failed transfers remain, their retries are exhausted. Mark the payout
   failed and record `payout_failed`.
4. Otherwise, complete the payout. Record `payout_sent` with `netCents` only
   when the net amount is positive. A zero-net payout completes silently.

`logEventPayoutAudit` writes either outcome to the owning tournament or
convention journal in the same mutation as the status change.

## Conventions and everything else

Convention lifecycle (`publishConvention`, `completeConvention`,
`cancelConvention`), the badge roster (`registerSelfForConvention`,
`cancelMyBadge`, `addGuestBadge`, `removeBadge`), badge review
(`approveBadge`, `rejectBadge`, `waitlistBadge`), and child attachment
(`attachTournament`, `detachTournament`, `createTournamentForConvention`) log
their `conventionAuditEvents`: the roster and attachment verbs from
model/conventions, badge review from model/badgeReview, the lifecycle
transitions still from their handlers in `conventions/lifecycle.ts` (the one
remaining handler-level write-and-log site, left for a convention-side pass).
A badge request logs `badge_requested`. Approving a paid badge logs
`badge_approved` and `payment_requested`; approving a free one logs
`badge_approved` alone. `badge_approved` and `badge_rejected` record the
status they replaced.
`addGuestBadge` writes `badge_enrolled` with the organizer, the guest's
name and the ticket name. For a paid ticket it adds
`organizerSettledFeeCents`, the price the organizer settles outside the app.
It never means the fee was collected.
Convention setup, details, visibility, ticket types, and invite links
(`conventions/invites.ts`) are silent configuration; `deleteConvention` /
`continueDeleteConvention` purge their journal and detach children, subject
to the convention-specific deletion rules above.

`organizations.ts` and `users.ts` (organization setup, membership invites,
profiles) belong to no event and write no journal. Operator decisions on
organization names go to the separate `organizationReviews` table. See
[organization review](organization-review.md).

## Adding a mutating entry point

Add its row here. If it records an event: add the arm to the validator
union, emit it from the model function that owns the write (handlers stay
thin adapters), cover it in a behavioral spec, and handle the arm in the
organizer UI (`audit-event-text.ts`, which the typecheck forces).

## Result reminder schedule

A changed schedule records `reminder_schedule_changed` with the staff actor
and new minute offset (null when disabled). Saving the same value writes
nothing. Player choices, installation details, payloads and delivery outcomes
stay out of the organizer journal. See [delivery operations](outbox.md).
