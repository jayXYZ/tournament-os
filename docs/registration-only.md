# Registration-only events

Use this format for a free standalone sign-up list. An Owner, Admin or Staff
member of the active organization can run it on the web.

1. Choose **Create new tournament** and check **Registration only**. Enter the
   name, local start, time zone and capacity (2–2,048). The start is for the
   schedule. Registration stays open until staff close or cancel it.
2. In **Settings**, choose visibility and whether to require approval. Review
   the public details, then **Publish**. Use the ordinary event page, invite
   link or join QR. A private event still needs an invitation for a first
   self-registration. Web and native participants can apply, see their own
   status and withdraw during registration.
3. In **Registrations**, review applications, promote or decline waitlisted
   entries, enroll by email or add guests by name. Staff enrollment takes a
   confirmed place immediately, subject to capacity. For an unnamed entry,
   use **Continue as guest** before closing if a name is needed on the list.
4. To free a confirmed place, open the entry menu, choose **Cancel
   registration**, review the name and confirm **Remove entry**. If the
   entry changes, reopen the menu and review it again. The cancellation
   remains in Activity and the entry leaves the download. A participant
   can apply again while registration is open.
5. In **Overview**, select **Close registration** and confirm. Resolve pending
   and waitlisted entries first. Even an empty roster can close. Closing is
   permanent and stops sign-ups, withdrawals, enrollments and admission
   decisions. Find the event again under **Completed** in the organizer
   Status filter. Registrations and Activity stay available. Participants
   can return by event link, and the event leaves their active list.
6. If the event is called off, choose **Cancel event** instead. This keeps
   the admission history, ends outstanding applications and prevents further
   downloads. Published events cannot be deleted. Close, cancel or remove
   unused drafts as appropriate before [archiving](organization-archive.md).

## Importing a roster

Active organization Owners, Admins and Staff can use **Registrations →
Import CSV** while registration is open. Follow the [CSV import guide](entrant-import.md)
and use the `name,email` template. Preview the file and check names, email
addresses, duplicate warnings and remaining capacity. Confirming admits
ready rows immediately, including when self-registration requires approval.
Closing or cancelling discards an open review and blocks both preview and
confirmation on the server. A previous review cannot reopen registration.

The import preview shows staff the addresses supplied in the file. Keep the
source file private. The download omits those addresses and the event-specific
duplicate detection keys. Its two columns cannot be used as an import template.

## Copying an event

Choose **Copy event** in Overview, review the date and select **Create draft**.
The free, standalone draft keeps the name, local start time and time zone,
venue, capacity, visibility and approval policy. Review event details before
publishing. It has a fresh public code and no entries, description, links,
invitations, activity, visiting roles, payments, deadlines, tables or phases. The
original event and its downloads are unchanged.

## Roster downloads

Use **Download confirmed roster (CSV)** on Overview or Registrations. Each
request checks the current account, active membership and active organization
on the server. The CSV covers every confirmed entry in this event, regardless
of table filters, search or pagination. The server records the actor, time
and count in Activity when it creates the CSV. It cannot confirm that the
browser saved the file.

| Column       | Value                                                                          | Who can download                                      | When                                                                          |
| ------------ | ------------------------------------------------------------------------------ | ----------------------------------------------------- | ----------------------------------------------------------------------------- |
| Row          | Sequential number in this file only                                            | Active Owner, Admin or Staff of the host organization | Open registration or closed under Completed, while the organization is active |
| Display name | Current player-safe name, or `Name withheld` for missing or email-shaped names | Same three roles                                      | Same window                                                                   |

A participant, invitation holder, member of another organization or signed-out
viewer has no download permission through that relationship. Drafts, cancelled
events, ordinary tournaments and archived workspaces have no export. Access
ends on membership loss. Existing copies remain with their recipients. Treat
names as private and remove local copies when no longer needed.

The export never reads the staff contact label. It omits internal IDs, codes,
emails, account links, payment data, conduct history and nonconfirmed rows.
Names may repeat. Claims or account updates can change names after closure
without changing who was admitted. Row numbers are unsuitable for matching
people across files. Import the file as UTF-8 comma-separated text with
double-quoted names. Embedded quotes are doubled, control characters and
line breaks become spaces, and names starting with anything other than a
letter or number get a leading apostrophe to prevent spreadsheet formulas.

## Integration notes

The immutable `registration only` format uses tournament storage, entry
rules and the terminal `completed` lifecycle. It has no phases, results,
profile placements, decklists, check-in or conduct lookup. There is no
entry fee, checkout or payout. Closing writes `registration_closed` and
schedules the normal removal from active lists. Staff competition links
return to Overview. Participant play, payment and decklist links on the web
return to event details. Native stays on the registration screen.

- Visiting judge, scorekeeper and coverage roles are unavailable in this
  mode. A staff link grants no access to the roster, tables or scores.
- A live mobile join link can open the same registration screen in the app.
  Confirmed participants stay on that screen even with a stale deck link.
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
