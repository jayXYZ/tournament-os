# Paper Pairings feature plans

## Milestone 3 — Publication and communications

**Drafts for review · 14 December 2026 · Base `ad5a80a5`**

Players can check the last round's standings while staff review the next
pairings. A delayed notification must respect the same release decision
as the screen it opens. The [roadmap](../../../TODO.md#milestone-3--publication-and-communications)
tracks implementation separately from the rehearsal.

| Feature                                                   | What ships                                                                             | Depends on                                 |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------ |
| [F12 · Publication](F12-publication.md)                   | Choose who sees pairings, standings and decklists. Keep the existing round workflow.   | Existing round release, F1 and F7          |
| [F13 · Durable events](F13-outbox.md)                     | Show a short pairing toast and retry external deliveries only while relevant.          | Can start alongside F12                    |
| [F14 · Decklist publication](F14-decklist-publication.md) | Show collected lists at tournament completion by default, including staff corrections. | F4 and F12                                 |
| [F15 · Transactional email](F15-email.md)                 | Send explicit staff and tournament invitations. Automatic emails remain undecided.     | F13, existing identity and admission rules |
| [F16 · Native push](F16-push.md)                          | Route alerts to a device and schedule result reminders from adjusted deadlines.        | F12, F13 and F11                           |

### Milestone 3 decisions for review

- F12 keeps the current pairing and standings defaults. F14 proposes
  sharing the latest saved list automatically, including unverified lists
  with recognized cards that meet the other eligibility rules.
- F13 uses a temporary pairing toast with no inbox or email. F15 leaves
  registration confirmations and waitlist promotion emails open for review.
  Named lists, acceptance tracking and ordered waitlists remain in F19.
- F16 proposes one preferred device and opt-in reminders. F13 parks uncertain
  sends when the provider cannot safely deduplicate them.

### Integration and verification

Use the existing [pairing release](../../../packages/backend/convex/model/progression.ts)
to trigger assignment notices. F12 owns the server visibility decision.
F13 owns transition recording, in-app notices and delivery attempts.
Integrate both before enabling external sends. Keep provider choice open
until retry and receipt behavior can be tested. Use capture adapters
during development.

Follow the [glossary](../../../CONTEXT.md), [audit policy](../../audit-policy.md),
[web design guide](../../design/README.md) and [environment contract](../../environment.md).
Update them as features land. Keep public responses explicit, reads bounded
and provider credentials server-side. Cover role loss, account switching,
keyboard focus, screen-reader announcements and narrow screens. Record
required pre-production resets instead of migrating old fixtures.

For each feature add focused model, Convex and client tests and run
`pnpm check`. Run authenticated browser and device checks separately.
On one merged build, [rehearse hold, release, retry and rewind](M3-rehearsal.md)
and record results in [delivery status](../../delivery-status.md).

## Milestone 2 — Competitive operations

**Drafts for review · 13 December 2026 · Base `73e2b2f9`**

Players raise a hand and call for a judge at the table. Most questions end
there. The [web tools](../../../TODO.md#milestone-2--competitive-operations)
let staff act directly on a pairing or registration when something needs
to change. Staff can grant time without filing an incident report.
Formal warnings and penalties have a private record.

| Feature                                 | What ships on the web                                                      | Depends on                                 |
| --------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------ |
| [F8 · Late entry](F8-late-entry.md)     | Admit a late player from Registrations and preview missed rounds.          | F3, F7                                     |
| [F9 · Adjudication](F9-adjudication.md) | Award a loss from Pairings or disqualify a player from Registrations.      | F6, F7, merged F8                          |
| [F10 · Conduct](F10-conduct.md)         | Record formal warnings and penalties from Pairings or Registrations.       | F7, F9                                     |
| [F11 · Table tools](F11-table-tools.md) | Show adjusted deadlines and flag missing results in Pairings and Overview. | Existing timers and results, F9 for awards |

### Decisions for review

- **F8** proposes closing late entry when the last round of the first
  Swiss phase is paired. Every admitted player then has a round left to play.
- **F9** proposes that a DQ survives rewind and cannot be reversed. It can
  apply to a confirmed entrant who has already dropped or been eliminated.
- **F10** proposes limiting conduct history to the owning organization and
  retaining private records for 12 months after event closure.

### Shared decisions

- Land F8 and F9 sequentially. Both change results, standings and progression.
  Rerun ranking, cut, bracket, manual pairing and rewind tests after **each**.
- Keep routine judging off the site. No player request button, dispatch
  queue or dedicated Judge tab. Revisit navigation when a future tool
  such as deck checks has a concrete need for its own screen.
- Apply [F7](F7-permissions.md) to every staff read and write. Judge is a
  job at the venue. Derive the owning organization from the target and
  reject mismatched IDs. Test all three roles, pending invites, outsiders
  and revocation during an open form.
- Follow the [glossary](../../../CONTEXT.md), [audit policy](../../audit-policy.md)
  and [design guide](../../design/README.md). Use bounded reads and explicit
  return fields. Test player, public, print and staff views separately.
  Keep held pairings and cuts private. Preserve existing native player
  results and history. Defer mobile judge tools until the web workflows
  merge and pass rehearsal.
- For each feature add focused server and web tests, run `pnpm check` and
  exercise the browser scenarios separately. Update the glossary and audit
  policy as behavior lands. Document any required pre-production reset.

### Milestone 2 rehearsal

Use one merged build, a free best-of-three Swiss event with a cut, Owner,
Admin, two Staff accounts and separate players. Use test identities and
a second organization for access checks.

1. Leave room under capacity. Admit a late guest during a held round.
   Compare the printed pairings before and after. Verify the guest's
   losses and check that players cannot see the held round.
2. Publish. Answer a rules question at the table without touching the app.
   Have Staff grant time from Pairings. Compare the adjusted deadline in
   Overview and Player View. Confirm no score or conduct record was created.
3. Issue a formal warning from Pairings and review it in Registrations.
   Flag an empty table with a missing score. Verify completion waits, then
   enter the recovered score. At another table record a no-show, correct
   the result and check participation separately. Verify the late guest
   plays the next round.
4. Simulate loss of active membership with a penalty form and private history
   open. Use an isolated test fixture while the staff UI only revokes pending
   invitations. Check direct links, stale submissions and continued player
   access. Verify a staff member from another organization cannot read the case.
5. Rewind an untouched round, pair again and check for stale table flags.
   Exercise a double loss in Swiss and a DQ after the cut. Compare the final
   standings, printout, bracket and staff history with the saved round records.

Record the revision, environment, browsers, expected and observed outcomes
and gaps in [delivery status](../../delivery-status.md). Omit private notes,
player data and credentials.

## Milestone 1 — Event-day essentials

**Original proposals · 12 December 2026 · Base `5c335bf0`**

The six pilot features have merged. F2 remains optional. The original
decisions and verification plan below are historical. See the
[roadmap](../../../TODO.md#milestone-1--event-day-essentials) for current status.

| Proposal                          | First release                                                                                         |
| --------------------------------- | ----------------------------------------------------------------------------------------------------- |
| [F1 · Printing](F1-print.md)      | Print held pairings by last name by default and slips for every table. Publish separately.            |
| [F2 · CSV](F2-standings-csv.md)   | Optional. No feature requires it for the pilot.                                                       |
| [F3 · Check-in](F3-check-in.md)   | Optional attendance with an explicit decision for missing players before pairing.                     |
| [F4 · Decklists](F4-decklists.md) | Import lists and enforce format legality by default. Organizers can allow illegal submissions.        |
| [F5 · Native](F5-native.md)       | Standings, history, self-drop and editing the player's own list. Keep the current match one tap away. |
| [F6 · Results](F6-results.md)     | Confirm intentional draws at 0–0, reject 0–0–0 and suggest an editable 1–1–1 in best-of-three Swiss.  |
| [F7 · Staff](F7-permissions.md)   | Staff run all events. Admin also manages the organization. Only Owner can archive or delete it.       |

### Remaining decision for review

- **F4** proposes blocking unverifiable submissions under enforcement.
  Staff can turn enforcement off to collect lists for manual review.

### Shared decisions for parallel work

- **F1** consumes ranked rows directly. F12 must preserve staff printing
  before release while keeping held pairings out of player and public views.
- **F3 and F7** use organization membership for all staff actions, including
  attendance overrides. F3 owns registration and progression. F7 owns the
  role checks. All three roles can resolve an absence and start play.
- **F4 and F5** share the revision-checked submission contract. F4 owns
  parsing, validation and the tournament flag. F5 can build structured editing
  independently. Before enabling enforcement, test both clients against
  refusals, changed settings and unavailable data without losing drafts.
- **F5 and F6** share the native match screen. F5 owns navigation and drop
  confirmation. F6 owns the scoreboard and score-entry rules. Test the combined
  screen, including returning from a tab with an unfinished score. Both
  features touch the player API. F5 owns drop preconditions and F6 owns
  result arguments. Update shared callers and both clients with each change.
- **F6 and F7** share the invitation screen. F6 owns pending-invitation
  copy. F7 keeps the Admin and Staff choices for invitations issued by an
  Owner or Admin. Review organizer operations with all three roles.

### Evidence expected for each proposal

Use the [glossary](../../../CONTEXT.md) for tournament terms and the
[design guide](../../design/README.md) for web interactions. Include keyboard,
focus and assistive-technology checks for new controls. For backend work,
follow the repository's Convex guidelines, keep reads bounded, validate
response fields and test permissions on the server. Record any pre-production
database reset required by a schema change.

After approval, use a separate thread and worktree per feature. Start from
current main, verify the baseline, add focused tests and run `pnpm check`.
Follow the previous implementation and council process. Use GPT-6.3 Astra
for implementation, then fresh read-only reviews from GPT-6.3 Astra, Opus 5.5
and Fable 5.2, all at high reasoning. Recheck accepted changes and report
the rounds, test results and gaps in each PR against `main`.

On the merged build, run the [17-player rehearsal](../../../TODO.md#milestone-1--event-day-essentials).
Save the revision, environment, device or browser, expected and observed
outcomes and unresolved issues. Keep credentials and player data out of evidence.
Use saved round records for recovery. The drill does not depend on CSV.
