# First batch for the free Constructed pilot

**Drafts for review · 12 December 2026 · Base `5c335bf0`**

The [roadmap](../../../TODO.md#next-priorities) has six active proposals.
F2 remains available if an organizer needs a spreadsheet handoff. No
implementation has started.

| Proposal                          | First release                                                                                         |
| --------------------------------- | ----------------------------------------------------------------------------------------------------- |
| [F1 · Printing](F1-print.md)      | Print held pairings by last name by default and slips for every table. Publish separately.            |
| [F2 · CSV](F2-standings-csv.md)   | Optional. No feature requires it for the pilot.                                                       |
| [F3 · Check-in](F3-check-in.md)   | Optional attendance with an explicit decision for missing players before pairing.                     |
| [F4 · Decklists](F4-decklists.md) | Import lists and enforce format legality by default. Organizers can allow illegal submissions.        |
| [F5 · Native](F5-native.md)       | Standings, history, self-drop and editing the player's own list. Keep the current match one tap away. |
| [F6 · Results](F6-results.md)     | Confirm intentional draws at 0–0, reject 0–0–0 and suggest an editable 1–1–1 in best-of-three Swiss.  |
| [F7 · Staff](F7-permissions.md)   | Staff run all events. Admin also manages the organization. Only Owner can archive or delete it.       |

## Remaining decision for review

- **F4** proposes blocking unverifiable submissions under enforcement.
  Staff can turn enforcement off to collect lists for manual review.

## Shared decisions for parallel work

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

## Evidence expected for each proposal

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
