# Import entrants

Organization owners, admins and staff can import entrants. A visiting judge,
scorekeeper or coverage assignment grants no import access.

For a [registration-only event](registration-only.md), import is available
once the event is published, until it is completed or cancelled. The pre-start rules below apply. A confirmed
import immediately admits the ready entries, even when self-registration
requires approval. Closing or cancelling the event invalidates pending
previews. There are no fees, check-ins, table assignments or late losses.
Use the blank template for each new file. The roster download has a different
format and omits contact information.

In **Registrations → Import CSV**, download the template for this event.
Events without qualifier fields use the [two-column template](../apps/web/public/entrants.csv).
Use a comma-separated UTF-8 file up to 64 KiB with at most 100 entrants.
Keep `name,email` first, in that order. This synthetic example shows all three
pre-start options.

```csv
name,email
"Rivera, Jo",jo@example.test
Morgan Lee,
,ren@example.test
```

Quote names that contain commas and double any quotation marks inside a
quoted name. Use one line per name, up to 80 characters. Blank lines are
ignored. Use one email address per row. Omit any extra columns and private
notes. Check spellings carefully because a player can claim the seat through
the address you supply.

1. Choose **Preview CSV**. Check each line, including the seats left, duplicate
   warnings and any cancelled registrations that would be reused. No seats
   change during preview.
2. Fix errors in the source file, choose it again and preview it. Errors,
   including overflow beyond capacity, block the whole batch. Split large
   files with a header on each part. If enrollment is rate limited, wait
   before retrying.
3. **Confirm import** admits only the ready rows and skips duplicates. If
   the file or admission decisions change, preview again. Check the roster
   after confirmation. For paid tournaments, settle any fees outside the app.

## Qualifier fields

For a synthetic check from import through final export, follow the
[local qualifier rehearsal](pilot-qualifier-rehearsal.md).

For events with [registration fields](registration-fields.md), the template
adds only the enabled columns. Use synthetic data during the pilot.

```csv
name,email,publisher_id,eligibility
River Lee,river@example.test,SYN-0042,yes
Jordan Hill,,SYN-0081,yes
```

- Append `publisher_id` and `eligibility` in either order. Headers ignore
  case. Omit an optional column or leave its cells blank. Keep the commas
  for empty cells. Unknown, repeated and disabled columns are rejected.
- Use only answers supplied by the player for this event. Keep IDs as text,
  including leading zeros. Enter `yes` only for a positive confirmation.
  Never include sharing choices, documents, birthdates or explanations.
- Review the column numbers and required fields. Preview hides private
  values. Missing required answers, invalid values and malformed rows
  block confirmation, even on a duplicate. Correct them in the source
  file and preview again. These checks apply before and during play.
- A repeated name or email skips the duplicate without replacing stored
  answers. An exact publisher ID repeated across otherwise ready rows
  blocks the batch for review. Import never looks up stored private IDs
  to identify entrants or flag duplicates. Confirmation rechecks the
  reviewed file, including values hidden from preview.
- Each new filing starts private. Only the player holding the registration
  can choose to share. Keep answers out of names and late-entry reasons.
  Remove local source files when finished. Deleting answers in the app
  cannot erase those files.

## How seats are handled

- Import uses organizer [Enrollment](../CONTEXT.md). A name alone
  adds a guest. A name can't be an email address. An email alone leaves a
  new entry awaiting player details. Supplying both also names that entry
  for this event until the player claims it. The entry then follows the
  name on their account. A name without an email is final. A cancelled email
  registration can be reused and keeps its existing pre-start name. Import
  creates no account or payment order and sends no invitation.
  Invite-only events accept organizer enrollment. If an automatic waitlist
  has active tickets, let the queue advance before importing. A draft or
  sent invitation alone does not block import or count as acceptance.
- Import skips repeated email addresses and possible namesakes, including
  matches in registration history and the real name of a player listed by
  username. Name comparison ignores case, extra
  spaces and equivalent Unicode forms. Review namesakes individually before
  using the single-player controls. Resolve pending, declined, dropped or
  waitlisted entries from their existing rows. Events with over 4,096
  historical registrations require individual enrollment.
- Competitive registrations keep a tournament-specific digest of an imported
  email to detect repeats even after a claim and email change.
  [Registration-only rosters](registration-only.md#importing-a-roster) and
  events with [registration fields](registration-fields.md) also keep a
  digest for each address staff enroll before play. Cleanup after closure
  or cancellation removes those separate records. Treat digests as
  pseudonymous data. They cannot establish
  ownership. The import does not save a copy of the file.
- When check-in is enabled, review each new active seat before play. Resolve
  missing names through a claim or **Continue as guest**. That name also
  lasts until the player claims the entry.
- Once round one is paired, import is available only while another round
  remains to pair in the first Swiss phase. Every entrant needs a name.
  With an email, that name lasts until the player claims the entry, which
  then follows their account. A cancelled entry already tied to an account
  uses the account's name from the start.
  Review each missed loss, including held or open rounds, and the first
  eligible round. Enter a shared reason for Activity and **Confirm losses
  and import**. Use separate batches for different reasons. Check-in stays
  frozen. Review missing decklists in Registrations.
