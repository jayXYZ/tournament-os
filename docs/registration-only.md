# Registration-only events

Use this format for a free standalone sign-up list. An Owner, Admin or Staff
member of the active organization can run it on the web.

The web form for creating these events was removed in December 2026 until
organizers ask for it. Existing events still work and can be copied. To
create one, call `tournaments.lifecycle.createRegistrationEvent`.

1. Create the event through the API with a name, start, time zone and
   capacity (2–2,048), or use **Copy event** to repeat one on a new date and
   change the rest in **Settings**. The start is for the schedule.
   Once open, registration stays open until staff close or cancel the event.
2. In **Settings**, choose visibility, approval, invitation, waitlist and
   registration field rules. Review the public details, then **Publish**
   and choose whether registration opens now, at a set time or when you open it.
   Use the event page, invite link or join QR. Private events need an
   invitation for initial access. **Invite only** also requires a personal
   invitation for a new application. Web and native participants can see
   their own status and withdraw until the event is
   completed or cancelled.
3. In **Registrations**, review applications, promote or decline waitlisted
   entries, enroll by email or add guests by name. Staff enrollment takes a
   confirmed place immediately, subject to capacity. For an unnamed entry,
   use **Continue as guest** before closing if a name is needed on the list.
   It lasts until the player claims the entry, which then follows the name
   on their account.
4. To free a confirmed place, open the entry menu, choose **Cancel
   registration**, review the name and confirm **Remove entry**. If the
   entry changes, reopen the menu and review it again. The cancellation
   remains in Activity and the entry leaves the download. A participant
   can apply again while registration is open. To enroll them again by
   email, open their cancelled row, select **Re-enroll by email**, confirm
   the address and collect fresh details. A previous enrollment form
   cannot undo a later withdrawal. Name-only guests have no email to
   confirm. Reinstatement applies only to competitive events.
   If a promotion, withdrawal or re-entry changes the decision, review
   the current entry before retrying.
5. In **Registrations**, select **Close registration**, review the confirmed count
   and confirm. A count change requires another review. Resolve pending
   and waitlisted entries first. Even an empty roster can close. Closing is
   permanent, completes the event and stops sign-ups, withdrawals, enrollments and admission
   decisions. Find the event again under **Completed** in the organizer
   Status filter. Registrations and Activity stay available. Participants
   can return by event link, and the event leaves their active list. If
   registration isn't open, **Complete event** does the same.
6. If the event is called off, choose **Cancel event** instead. This keeps
   the admission history, ends outstanding applications and prevents further
   downloads. Published events cannot be deleted. For an unpublished draft,
   use **Delete this event**. Drafts cannot be cancelled. Resolve open events
   and drafts before [archiving](organization-archive.md).

If a player changes their email after Claim, confirm their current address
before using **Re-enroll by email**. If an address is ambiguous or points
to another registration, ask the player to register directly with fresh
details. Do not reuse an earlier form or CSV. A later holder of the old
address can register on their own under the normal admission rules.

Until the event is completed or cancelled, the roster keeps an event-specific digest of
each address staff use to enroll someone, including through CSV. This
prevents an old form from creating a second seat after an address change.
These digests are pseudonymous data. They stay out of downloads, never
grant Claim and are erased during cleanup after closing or cancellation.

## Invitations, waiting and private answers

For **Invite only**, follow the [personal invitation guide](invitation-email.md).
Players accept on the web with the matching account. A shared link or QR
alone cannot take a new seat. Revoking a link leaves an existing entry in
place. Staff can enroll directly, subject to capacity and queue priority.

With **Automatic waitlist**, a full event issues numbered tickets in order.
In approval mode, moving an application to the waitlist authorizes automatic
promotion. When a place opens, the next eligible ticket confirms for free.
Players should check the event page for updates. To close, wait for promotions
and resolve remaining tickets by withdrawal or rejection. Closing never
silently discards a ticket. Cancellation ends the queue. Participants
immediately stop seeing approval and promotion prompts, even while
ticket cleanup is pending.

[Registration fields](registration-fields.md) apply to applications,
waitlist requests, staff enrollment and CSV import. Collect required answers
before admission. Put eligibility criteria in the event details so native
players can read them before confirming. A matching account can **Claim**
an existing seat without resubmitting answers, even after the invitation
expires or the event closes. On a closed event, choose **Sign in to check
your registration** to check a place or Claim an existing seat.

Until the event is completed or cancelled, the holder can see the original answers and optionally
share them with current active organization Owners. Sharing starts off.
Admin and Staff roles confer no access to saved answers.
Closing or cancelling immediately ends reads and
schedules deletion. A later Claim cannot restore answers.

## Importing a roster

Active organization Owners, Admins and Staff can use **Registrations →
Import CSV** once the event is published, until it is completed or cancelled. Follow the [CSV import guide](entrant-import.md)
and download the event template. It starts with `name,email` and adds
`publisher_id` or `eligibility` for enabled fields. Check the mapping before
confirming. The preview hides private answers. Check names, email
addresses, duplicate warnings and remaining capacity. Confirming admits
ready rows immediately, including when self-registration requires approval.
Closing or cancelling discards an open review and blocks both preview and
confirmation on the server. A previous review cannot reopen registration.

A fresh CSV preview can show **Reuse cancelled registration** for a
matching current address. Collect fresh answers and review that row before
confirming. A later withdrawal invalidates the preview. If staff previously
used a different address for that entry and the new address is unfamiliar
to the roster, use **Re-enroll by email** on the cancelled row first.

The import preview shows staff the addresses supplied in the file. Keep the
source file private. The download omits those addresses and the event-specific
duplicate detection keys. Its two columns cannot be used as an import template.

## Copying an event

Choose **Copy event** in Settings, review the date and select **Create draft**.
The free, standalone draft keeps the name, local start time and time zone,
venue, capacity, visibility, approval, invitation, waitlist and registration
field settings. Review event details before publishing. It has a fresh public
code and no entries, tickets, answers, sharing choices, description, links,
invitations, activity, visiting roles, payments, deadlines, tables or phases. The
original event and its downloads are unchanged.

## Roster downloads

Use **Download confirmed roster (CSV)** in Registrations. Each
request checks the current account, active membership and active organization
on the server. The CSV covers every confirmed entry in this event, regardless
of table filters, search or pagination. The server records the actor, time
and count in Activity when it creates the CSV. It cannot confirm that the
browser saved the file. Filenames use the UTC download time and omit the
event name and code.
Each account can make up to 20 downloads in a burst. The allowance
refills by one per minute, independently of other staff and roster actions.

| Column       | Value                                                                                | Who can download                                      | When                                                                          |
| ------------ | ------------------------------------------------------------------------------------ | ----------------------------------------------------- | ----------------------------------------------------------------------------- |
| Row          | Sequential number in this file only                                                  | Active Owner, Admin or Staff of the host organization | Open registration or closed under Completed, while the organization is active |
| Display name | Real name first when available, or `Name withheld` for missing or email-shaped names | Same three roles                                      | Same window                                                                   |

A participant, invitation holder, member of another organization or signed-out
viewer has no download permission through that relationship. Drafts, cancelled
events, ordinary tournaments and archived workspaces have no export. Access
ends on membership loss. Existing copies remain with their recipients. Treat
names as private and remove local copies when no longer needed.

The export never substitutes an enrollment email for a name. It omits internal IDs, codes,
emails, account links, invitation lists, tickets, payment data, conduct
history and nonconfirmed rows. Even after a player shares answers, the
download excludes publisher IDs, eligibility and sharing choices.
Names may repeat. Claims or account updates can change names after closure
without changing who was admitted. Row numbers are unsuitable for matching
people across files. Import the file as UTF-8 comma-separated text with
double-quoted names. Embedded quotes are doubled. Direction controls and
invisible separators are removed. Joiners within names and emoji remain.
Control characters and line breaks become spaces. Blank or formatting-only
names become `Name withheld`. Names starting with anything
other than a letter or number get a leading apostrophe to prevent
spreadsheet formulas.

## Integration notes

The immutable `registration only` format uses tournament storage, entry
rules and the terminal `completed` lifecycle. It has no phases, results,
profile placements, decklists, check-in or conduct lookup. There is no
entry fee, checkout or payout. Closing writes `registration_closed` and
schedules the normal removal from active lists. Staff competition links
return to Registrations, or to Settings before publication. Participant play, payment and decklist links on the web
return to event details. A public standalone payment link redirects even
when signed out. When a link might be private or missing, both clients
offer sign-in without disclosing the event. Native stays on the
registration screen for standalone events.

- Visiting judge, scorekeeper and coverage roles are unavailable in this
  mode. A staff link grants no access to the roster, tables or scores.
- A live mobile join link can open the same registration screen in the app.
  Confirmed participants stay on that screen even with a stale deck link.
- Reset pre-production fixtures created with the earlier single-address
  replay check. There is no backfill for previous enrollment addresses.
- The web Registrations view takes the managed tournament from its route.
  Keep enrollment and cancellation controls scoped to the selected event.
- Starting tables, fixed requests and table moves apply only to competition.
  A registration-only copy never inherits a table range.

## Local verification, 2026-12-18

Tested revision `4d1fcb14d0a673f7737754ab39f2fc3f580a1227` with synthetic
data and mocked clients. `pnpm check` passed dependency, formatting, type
and lint checks and all 2,174 tests. The focused runs also passed.

- `pnpm --filter @paper-pairings/backend test registrationOnly` passed 7
  tests covering creation, admission, staff enrollment, permissions, CSV
  safety, closure, cancellation and isolation from competition and payments.
- `pnpm --filter @paper-pairings/web test enrollment-dialogs registration-controls tournament-public-page player-controller.test`
  passed 138 tests, including organizer controls, participant status and
  direct links.
- `pnpm --filter @paper-pairings/native test player.test` passed 38 tests,
  including the registration screen after confirmation and closure.

Convex CLI 1.42.0 loaded the schema and functions on an isolated anonymous
local instance with a dummy issuer. The UI tests used a DOM environment
with mocks. This check did not exercise a live browser, a native device,
external delivery, real payments or a shared deployment.

## Integration preparation, 2026-12-18

Tested `fb3e4ff67f6d144f336bfc3ce369740fd86ce65c` against pilot readiness
through `56576f9e9d8645359228301ed9ccb240155e6c58` (#112). The focused
suites used `VITEST_MAX_WORKERS=2`, synthetic Convex fixtures and mocked UI
clients. All 416 tests passed.

- `pnpm --filter @paper-pairings/backend test registrationOnly cloneTournament drops eventStaff publicDecklists decklists publication paymentsPayouts returnContracts guestEnrollment registrationsPaymentFilter attendance`
  passed 182 tests. Checks included stale cancellation reviews, empty copies
  with fresh codes, refusals for visiting roles and decklists, the public
  results boundary and a payout sweep that produced no payout.
- `pnpm --filter @paper-pairings/web test registration-controls copy-tournament-dialog organizer-drop enrollment-dialogs tournament-public-page player-controller.test join-route event-staff-board attendance fixed-table-dialog`
  passed 193 tests. These included the mobile join prompt, direct links,
  settings, copying, reviewed cancellation and ordinary tournament controls.
- `pnpm --filter @paper-pairings/native test player.test` passed 41 tests in
  the DOM environment, including closed rosters and opponent decklist access
  in competitive events.
- Backend, web and native TypeScript checks passed. Prettier and targeted
  web and backend ESLint checks passed for the integration edits.

An incognito browser loaded a disposable loopback fixture with the actual
registration controls, organizer drop dialog and copy dialog from
`a503056d4e497baf9e137b652f8ca5451d7d79bc`. Those components were unchanged
at the tested revision. The fixture mocked queries, mutations and navigation.
After a reviewed removal the count fell from two to one. Copy requested a
draft seven days later with both deadlines null. Confirming closure removed
the close button. The browser completed a 39-byte synthetic CSV download
after closure. Backend tests separately checked authorization and CSV contents.

This preparation did not run a full signed-in browser flow, device checks,
deployment, external delivery or real payments. Full verification and review
remain pending the import, F20b, F26 and claim integrations.

## CSV import and table controls, 2026-12-18

Tested the code in `9f9ab558db97f34697737357f9a2bcfaaff88987` after merging
pilot readiness through `768d0194` (#116). The subsequent merge of `67c47fb3`
changed only the upstream project checklist. Local tests used synthetic
Convex fixtures, mocked clients and `VITEST_MAX_WORKERS=2`. All 478 targeted
tests passed.

- `pnpm --filter @paper-pairings/backend test registrationOnly entrantImport fixedTables manualPairing cloneTournament deckChecks eventStaff drops publicDecklists publication registrationsPaymentFilter guestEnrollment attendance paymentsPayouts returnContracts`
  passed 223 tests. A standalone import admitted named and email-only rows
  and skipped a duplicate. Tests rejected unauthorized requests, a changed
  file, overflow, starting tables and stale confirmations after closure or
  cancellation. The exact download before and after closure contained only
  row numbers and escaped names, including a withheld name and a formula
  prefix. No rounds, standings, decklists, orders or payouts appeared.
- `pnpm --filter @paper-pairings/web test entrant-import-dialog registration-controls copy-tournament-dialog organizer-drop enrollment-dialogs tournament-public-page player-controller.test join-route event-staff-board attendance fixed-table-dialog table-tools tournament-progress-bar`
  passed 214 tests. The roster test confirmed an import and discarded a
  second open review on closure. Settings, entry menus and copy previews
  excluded table controls for standalone events. Competitive cases covered
  late losses, starting tables, held table edits and copied table ranges.
- `pnpm --filter @paper-pairings/native test player.test` passed 41 DOM tests.
  Backend, web and native TypeScript checks passed. Prettier and targeted
  web and backend ESLint checks passed for the integration edits.

This pass used no shared deployment, external delivery or real payments.
It did not exercise the new import in a live browser or on a device. The
earlier browser fixture covered different controls. Full verification,
council review, claim and standings changes and F23 remain pending.

## Pinned dependency preparation, 2026-12-18

Tested code `5e7744a0c67d770997cbce86d35d918f12454266` starts from
`a1c653c394e5c2dffe8c5404562cbbadd0f75510`, which already contained
pilot readiness `67c47fb3025d67c3c857b62e0b312193c93a6046`. The two
merge parents brought in invitations, waitlisting, Claim, registration
fields, names, scale and standings at
`17230503fb7b75f94848108f9949df201a1a32f0`, then deck reuse at
`dba2f65dcf54b223391330b7a15246296e710cb1`. Both histories are intact.

All commands used `VITEST_MAX_WORKERS=2`. The 510 focused tests passed.

- `pnpm --filter @paper-pairings/backend test registrationOnly registrationFields waitlist invitations entrantImport cloneTournament guestEnrollment eventStaff deckChecks decklistLegality decklists standingsReview standingsNames`
  passed 259 tests. Required answers survived CSV enrollment and Claim.
  Sharing with an Owner left the exact two-column export unchanged. Losing
  staff membership blocked downloads both before and after closing. Closure
  blocked answer reads before cleanup and preserved a later Claim. Revoked
  invitations failed, tickets advanced in order and open tickets prevented
  closure. Copying across a daylight saving change kept the venue, local
  time and admission rules and left tickets, invitations and answers behind.
  Direct deck reuse and standings controls remained unavailable.
- `pnpm --filter @paper-pairings/web test registration-controls entrant-import-dialog organizer-drop enrollment-dialogs tournament-public-page copy-tournament-dialog decklist-editor player-controller.test`
  passed 207 tests. They covered private column mapping, discarding a
  preview on close, clearing unsent answers on Claim, copy and settings
  controls and participant routes.
- `pnpm --filter @paper-pairings/native test player.test` passed 44 tests.
  A closed roster offered Claim without an answer form. Waiting players
  saw their ticket. Registration links stayed on the event screen.

`VITEST_MAX_WORKERS=2 pnpm check` passed dependency, formatting, type and
lint checks and 2,470 tests across the workspace (174 shared, 1,168 backend,
506 tournament core, 108 native and 514 web). The first run caught a
shadowed variable in the CSV mapping. The full rerun passed after the fix.

This pass used synthetic local fixtures, captured invitations, payment
mocks and DOM rendering. It did not exercise browser downloads, a device,
live delivery, real payments or deployment. Council review and a pull
request remain pending the dependency merges and reviewer availability.

## Local integration through pilot readiness #130, 2026-12-18

Tested revision `b6bf8d865423249e629a601d48fb5e0e0e36f8d5`. Starting
from `f3cad74abe3f7f4d26e4fa4200cd0c0d47289a07`, the branch merged
pilot readiness `a91630252095aa15a821d63a2573a8747204749d`, then
the pinned invitation and waitlist integration
`8840feb5baec59290f6a8d37be8ec40138a38894`. Both merges preserved
history. Only regression tests changed after the merges.

All 625 focused tests passed with `VITEST_MAX_WORKERS=2`.

- `pnpm --filter @paper-pairings/backend test registrationOnly registrationFields waitlist invitations entrantImport cloneTournament guestEnrollment eventStaff decklists standingsReview standingsNames paymentsFees entryFeeSettings paymentsCheckout paymentsPayouts paymentsRefunds organizationArchive`
  passed 360 tests. Sharing granted the Owner access while the Staff export
  still contained only row numbers and names. A participant who lost Staff
  access could still read their own answers until closure. They could no
  longer close the event or export. Replaying a stale sharing decision or
  registration after Claim could neither restore consent nor replace answers.
  A stale withdrawal left a promoted seat intact. Closing invalidated an
  unused personal invitation. Late queue and payout jobs left the roster
  intact. No order, refund, payout, transfer, phase, round, match, standings,
  decklist or visiting staff record appeared in the standalone fixtures.
- `pnpm --filter @paper-pairings/web test registration-controls entrant-import-dialog organizer-drop enrollment-dialogs tournament-public-page copy-tournament-dialog player-controller.test invitation-route payment-route payment-return standings-rows standings-review standings-view`
  passed 220 tests. A direct payment return redirected to the standalone
  event without reading an order or seat. Coverage also included competitive
  payment outcomes, standings, keyboard navigation and registration controls.
- `pnpm --filter @paper-pairings/native test player.test` passed 45 tests,
  including standalone Claim, ticket display, withdrawal and closed entry
  screens alongside competitive results.

`VITEST_MAX_WORKERS=2 pnpm check` passed dependency, formatting, type
and lint checks and all 2,514 workspace tests (174 shared, 1,193 backend,
506 tournament core, 109 native and 532 web).

This was a local check with synthetic fixtures, captured invitations,
mocked payments and DOM or component rendering. It did not exercise a live
browser, device, email provider, payment gateway or deployment. No council
review or pull request was part of this check.

## Council verification through pilot readiness #132, 2026-12-18

Revision `4b8a45c23c6492780c26656d6819c0f4532bf09c` merged pilot readiness
`e835dbf7658cd7007c7a404a19b2c860235c4fd0` into the pinned branch. The first
round of focused checks passed 360 backend, 221 web and 45 native tests.
The workspace run started on that revision passed 2,517 tests. The first
review edits began while its web tests were finishing.

An intermediate run during the fixes timed out at 120 seconds in the
2,048-player consecutive Swiss rewinds case with standings review off.
The same case passed with the original timeout in the clean run on
`c9c42ad5c102d78ca2a384883b0caee1e164a9a7`. That revision passed
`VITEST_MAX_WORKERS=2 pnpm check` with 2,521 tests. Focused runs covering
the changes used the same worker limit.

- `pnpm --filter @paper-pairings/backend test registrationOnly invitations waitlist registrationFields cloneTournament`
  passed 99 tests. They covered draft visibility, stale admission decisions,
  changed confirmed counts, Claim with an expired invitation and CSV safety.
  An earlier edit applied the count check to copy previews by mistake.
  The rerun verified that only closing a roster requires the count.
- `pnpm --filter @paper-pairings/web test registration-controls organizer-drop tournament-public-page`
  passed 161 tests, including dismissal of stale rejection and closure
  dialogs and the timestamped download filename.
- `pnpm --filter @paper-pairings/native test player.test` passed 45 tests on
  the preceding native changes in `e785afdf`. The event details appeared
  before the eligibility confirmation. Native code was unchanged at
  `c9c42ad5`.

Revision `907826eb5051779a7fbee87e60ba5e3a74a7ecce` passed
`VITEST_MAX_WORKERS=2 pnpm check` with all 2,521 tests, including the
2,048-player case at its original timeout. The focused reruns used the
same worker limit.

- `pnpm --filter @paper-pairings/backend test registrationOnly drops guestEnrollment registrationFields waitlist`
  passed 88 tests. These included refusing a stale staff restore after a
  second withdrawal and preserving name joiners in the CSV while removing
  directional overrides.
- `pnpm --filter @paper-pairings/native test player.test` passed 45 tests
  after updating the full-event message.

These checks used local synthetic fixtures, captured invitations, payment
mocks and DOM rendering. They did not exercise a live browser, native
device, shared deployment, external delivery or payment gateway.

## Invitation and roster integration through #133, 2026-12-18

Revision `0f4773797c7285354479716fb653e645faad0aa1` includes pilot readiness
`bbf78aaf0a377d9fe27057bbd54a838b675c4984` and the local F19 pin
`85349fb30fc18fc1c6dbf74f0374efae24d88baa`. All commands used
`VITEST_MAX_WORKERS=2` and the original timeouts.

- `pnpm --filter @paper-pairings/backend test registrationOnly invitations waitlist registrationFields drops`
  passed 106 tests. A stale approval left a replacement application pending.
  Expired invitations failed before scheduled cleanup. Staff could not skip
  the first ticket after a withdrawal. Pending applications, outstanding
  tickets and a changed confirmed count each blocked closure.
- `pnpm --filter @paper-pairings/web test organizer-drop registration-controls invitation-route tournament-public-page`
  passed 170 tests. A regression test first reproduced an approval dialog
  retaining private answers after a new rejection on the same row. The
  corrected dialog preserves the draft on an unchanged refresh and clears
  it when the reviewed admission changes. A promotion also dismisses a
  pending rejection, including a promotion to a payment offer.
- `pnpm check` passed dependency, formatting, type and lint checks and
  all 2,532 tests (174 shared, 1,203 backend, 506 tournament core, 109 native
  and 540 web).

These checks used synthetic data, captured invitations, payment mocks and
component rendering. They did not exercise a live browser, device, delivery
provider, payment gateway or deployment. Later F19 and F23 changes require
separate verification.

## Guest re-entry after staff cancellation, 2026-12-18

On `faf06884`, both new regression cases reproduced a retry loop. The
account saw no entry, but signing in or claiming a single event during
registration transferred a cancelled Guest row with its own revision.
The player could never supply that revision.

Revision `6a18eb5aa1123b20968863d1b43c36e7f834b018` checks the account's
entry before either transfer on standalone events. Both paths reused
the cancelled row once, including when another event prevented a whole
Guest merge. Claim alone could not restore the seat. A stale retry after
withdrawal failed, and a rejected Guest still received the decline message.

With `VITEST_MAX_WORKERS=2`, the focused command
`pnpm --filter @paper-pairings/backend test registrationOnly guestEnrollment participants invitations waitlist registrationFields paymentsCheckout`
passed 162 tests. `pnpm check` passed all checks and 2,535 tests (174 shared,
1,206 backend, 506 tournament core, 109 native and 540 web). Verification
used synthetic fixtures and mocks without live sign-in, delivery, payments,
device testing or deployment.

## F19, F23 and standings CSV integration through #135, 2026-12-18

Revision `7d0ea309501300b74d4a37283f7fd8f8e98f37e4` includes pilot readiness
`d38fbf575a2e2805d9299c8df8d6baa183af8ebf` and the local F19 pin
`b4afc8c56b72bf828d2daaa919879b163fb68c6c`, including F23 and F2.
All commands used `VITEST_MAX_WORKERS=2` and the original timeouts.

- `pnpm --filter @paper-pairings/backend test registrationOnly guestEnrollment registrationFields invitations waitlist paymentsCheckout standingsCsv cloneTournament`
  passed 187 tests. They covered the account entry before Claim, expired
  links and payment offers, stale checkout retries and ordered promotion.
  Unresolved applications and tickets blocked closure, as did a changed
  confirmed count. Once closed, a standalone roster refused stale staff
  answer removal and returned no standings CSV preview or download.
  Archiving removed the staff filing token and private answers.
- `pnpm --filter @paper-pairings/web test organizer-drop registration-controls invitation-route tournament-public-page decklist-review standings-export standings-view`
  passed 190 tests. A new filing version or admission revision invalidated
  an open reversal and cleared its draft. Ordinary refresh kept the draft.
  The roster download remained separate from competitive prize sheets.
- `pnpm --filter @paper-pairings/native test player.test join-event`
  passed 51 tests covering eligibility details, private answers, Claim,
  the paid queue and the standalone participant view through closure.
- `pnpm check` passed dependency, formatting, type and lint checks plus
  2,573 tests (174 shared, 1,230 backend, 506 tournament core, 109 native
  and 554 web).

The checks used synthetic fixtures, captured invitations, mock payment
flows and component rendering. No live browser, device, provider or
deployment was used.

## Staff re-enrollment and native event details, 2026-12-18

Revision `8b4416a4c550c47017f3d0cabb6580919645bb0a` passed the following
checks with `VITEST_MAX_WORKERS=2` and unchanged timeouts.

- `pnpm --filter @paper-pairings/backend test registrationOnly guestEnrollment registrationFields entrantImport waitlist paymentsCheckout`
  passed 136 tests. A previous enrollment form could not reverse a
  withdrawal after Claim. Reviewing the cancelled entry allowed a fresh
  filing. A different email, a newer withdrawal or closure blocked reuse.
  A reviewed CSV could reuse a cancelled row once. The initial fixture
  missed the required name column and was corrected before the rerun.
- `pnpm --filter @paper-pairings/web test organizer-drop enrollment-dialogs entrant-import-dialog registration-controls`
  passed 47 tests. A newer withdrawal dismissed the re-enrollment form
  and discarded its private answers.
- `pnpm --filter @paper-pairings/native test join-event player.test`
  passed 51 tests. Standalone details stayed visible without a qualifier
  form, after confirmation and after closure.
- `pnpm check` passed all checks and 2,575 tests (174 shared, 1,231 backend,
  506 tournament core, 109 native and 555 web).

These were synthetic local tests with mocked services and rendered
components. No live browser, device, provider or deployment was used.

## Enrollment retries and queue retirement, 2026-12-18

A regression test reproduced an old staff enrollment recreating a guest
and erased answers after Claim, withdrawal and a change of account email
on `2e1590840c6b4c9423cc9a9bc3982d700a675ee0`.

On `fecb0d09ac66643f74f0dcd59d20030024739660`,
`pnpm --filter @paper-pairings/backend test registrationOnly guestEnrollment registrationFields entrantImport paymentsCheckout returnContracts waitlist`
passed 143 tests. The original request failed even after a different
account acquired the old address. The CSV preview flagged the duplicate,
the roster export stayed empty and the new holder could not Claim.
Reviewing the cancelled entry allowed staff to file fresh, unshared
answers for the original player at their current address. The full
`pnpm check` passed 2,576 tests.

Merge `36603a2b53d671e73cc725da42edce78acf66e8b` incorporated F19 at
`785d252edeb319f9e3a9358cdad067dbdbed4887`.

- `pnpm --filter @paper-pairings/backend test registrationOnly guestEnrollment registrationFields entrantImport paymentsCheckout returnContracts waitlist invitations drops`
  passed 198 tests. Staff could not take a vacated seat ahead of the
  queue. After cancellation, delayed promotion jobs retired both tickets
  and stale approvals failed. The event refused downloads, the archive
  job erased private answers and no competitive or payment rows appeared.
  Normal closure required resolved tickets and preserved the confirmed
  roster. Optional invitations, checkout expiry and competitive
  reinstatement retries also passed.
- `pnpm --filter @paper-pairings/web test organizer-drop enrollment-dialogs entrant-import-dialog registration-controls invitation-route tournament-public-page`
  passed 193 tests, including separate review of standalone re-enrollment
  and competitive reinstatement.
- `pnpm --filter @paper-pairings/native test join-event player.test`
  passed 51 tests covering participant details, admission and closure.
- `pnpm check` passed dependency, formatting, type and lint checks plus
  2,581 tests (174 shared, 1,236 backend, 506 tournament core, 109 native
  and 556 web).

Both runs used `VITEST_MAX_WORKERS=2`, unchanged timeouts, synthetic
fixtures, captured invitations, mocked payments and rendered components.
No live browser, device, provider or deployment was used.

## Pilot readiness integration through #141, 2026-12-18

Merge `056d2d7b94cee4aa36bfe86b1e11c80222eb5db5` joined
`cf6c391214653afece60af4a3d2f110ce34bc095` with dev at
`2b6c1c5c84dda9062a0f5b79d78836f15be812f1`. The native player test
kept both the window dimensions mock and the registration actions.
Comparing zero-context diffs against the F19 pin and then dev showed
identical added and removed lines across the feature.

With `VITEST_MAX_WORKERS=2` and unchanged timeouts the following passed.

- `pnpm --filter @paper-pairings/native test join-event player.test report-result-scoreboard`
  passed 59 tests, including live type changes, draft preservation,
  registration-only event details and withdrawal.
- `pnpm --filter @paper-pairings/web test organizer-drop enrollment-dialogs entrant-import-dialog registration-controls invitation-route tournament-public-page copy-tournament-dialog standings-export`
  passed 207 tests for staff and participant screens, including reviewed
  re-enrollment, closing and separate competitive downloads.
- `pnpm --filter @paper-pairings/backend test registrationOnly guestEnrollment registrationFields entrantImport paymentsCheckout returnContracts waitlist invitations drops cloneTournament standingsCsv fieldSize`
  passed 234 tests. Coverage included mailbox reassignment after Claim,
  answer privacy, export access, ticket retirement, checkout expiry and
  2,048-player recovery.
- `pnpm check` passed dependency, formatting, type and lint checks and
  2,587 tests (174 shared, 1,239 backend, 506 tournament core, 112 native
  and 556 web).

These checks used synthetic local fixtures, captured mail, mock payments
and rendered components. They did not exercise a live device, browser,
external service or deployment.

## Participant status after cancellation and closure, 2026-12-18

Revision `68ed11e1871c96dbaaef8965ae940de4f44cf822` passed these checks
with `VITEST_MAX_WORKERS=2` and unchanged timeouts.

- `pnpm --filter @paper-pairings/core test join-action` passed 367 tests.
  Both clients treat pending and waitlisted applications as closed after
  standalone cancellation. Competitive event responses stayed unchanged.
- `pnpm --filter @paper-pairings/native test join-event player.test report-result-scoreboard`
  passed 59 tests. Cancellation hid a ticket awaiting cleanup. A visitor
  could sign in from the completed roster to check an existing seat.
- `pnpm --filter @paper-pairings/web test invitation-route tournament-public-page`
  passed 148 tests. The completed roster offered sign-in without starting
  a new admission. Cancellation removed pending and waitlist prompts.
- `pnpm check` passed all checks and 2,591 tests (174 shared, 1,239 backend,
  507 tournament core, 112 native and 559 web).

The tests used synthetic fixtures, rendered components and mocked sign-in.
No live account, browser, device, external service or deployment was used.

## Repeated mailbox changes and download limits, 2026-12-18

At `4104a77e9e12e33499d5fba778857377e6e4449a`, a new regression test
reproduced a generic enrollment form creating a second guest after the
player changed addresses twice. The first address was protected but
the second was available for replay.

Revision `3e45e7e900d899d0664c11515b1510c8eafe3cc7` passed the following
checks with `VITEST_MAX_WORKERS=2` and unchanged timeouts.

- `pnpm --filter @paper-pairings/backend test registrationOnly guestEnrollment entrantImport rateLimits registrationFields returnContracts waitlist tournaments-delete paymentsCheckout invitations`
  passed 214 tests. Both prior addresses resisted replay and CSV import
  recognized duplicates. A new mailbox holder could not Claim, no erased
  answers returned and closure cleanup removed both digests. An ambiguous
  cached address hid the re-enrollment action. A burst of 20 downloads
  exhausted the export allowance. The next request produced no audit entry,
  closure remained available and the allowance refilled.
- `pnpm check` passed all checks and 2,593 tests (174 shared, 1,241 backend,
  507 tournament core, 112 native and 559 web).

These checks used local synthetic accounts, captured invitations, mock
payments and rendered components. No live device, browser, provider,
deployment or external delivery was involved.

## Signed-out links, 2026-12-18

The new tests reproduced two issues on `b3c9fdd6`. A native event link
could offer no sign-in when a private roster was hidden. A public web
roster's payment URL could show a payment prompt before checking the
format.

On `7f3d14bbed3bf48e05ff1947607eb2130e60633a`, the following passed
with `VITEST_MAX_WORKERS=2` and unchanged timeouts.

- `pnpm --filter @paper-pairings/native test player.test join-event`
  passed 53 tests. The generic prompt revealed no event details and the
  link showed the confirmed place after simulated sign-in.
- `pnpm --filter @paper-pairings/web test payment-route payment-return tournament-public-page player-controller.test`
  passed 171 tests. Public rosters redirected before payment prompts for
  all four viewer states. Hidden or missing events used a generic prompt.
  Tournament order and seat reads still required a verified viewer.
  An initial assertion matched the CSS class `border` and was corrected
  to check the rendered text.
- `pnpm --filter @paper-pairings/backend test registrationOnly guestEnrollment paymentsCheckout`
  passed 83 tests including stale enrollment, mismatched address guidance
  and competitive checkout.
- `pnpm check` passed all checks and 2,599 tests (174 shared, 1,241 backend,
  507 tournament core, 113 native and 564 web).

These checks used synthetic fixtures, rendered components and mocked
authentication and payments. No live browser, device, external delivery,
provider or deployment was used.
