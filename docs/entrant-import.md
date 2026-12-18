# Import entrants

Organization owners, admins and staff can import entrants. A visiting judge,
scorekeeper or coverage assignment grants no import access.

For a [registration-only event](registration-only.md), import is available
only while registration is open. The pre-start rules below apply. A confirmed
import immediately admits the ready entries, even when self-registration
requires approval. Closing or cancelling the event invalidates pending
previews. There are no fees, check-ins, table assignments or late losses.
Use the blank template for each new file. The roster download has a different
format and omits contact information.

In **Registrations → Import CSV**, download the [blank template](../apps/web/public/entrants.csv).
Use a comma-separated UTF-8 file up to 64 KiB with at most 100 entrants.
Keep both columns in this order. This synthetic example shows all three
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

## How seats are handled

- Import uses organizer [Enrollment](../CONTEXT.md). A name alone
  adds a guest. An email alone leaves a new entry awaiting player details.
  Supplying both also names that entry for this event. A cancelled email
  registration can be reused and keeps its existing pre-start name. Import
  creates no account or payment order and sends no invitation.
- Import skips repeated email addresses and possible namesakes, including
  matches in registration history. Name comparison ignores case, extra
  spaces and equivalent Unicode forms. Review namesakes individually before
  using the single-player controls. Resolve pending, declined, dropped or
  waitlisted entries from their existing rows. Events with over 4,096
  historical registrations require individual enrollment.
- A tournament-specific digest of an imported email stays with its registration
  to detect repeats even after a claim and email change. Treat the digest as
  pseudonymous data. It cannot establish ownership. The import does not save
  a copy of the file.
- When check-in is enabled, review each new active seat before play. Resolve
  missing names through a claim or **Continue as guest**.
- Once round one is paired, import is available only while another round
  remains to pair in the first Swiss phase. Every entrant needs a name.
  Review each missed loss, including held or open rounds, and the first
  eligible round. Enter a shared reason for Activity and **Confirm losses
  and import**. Use separate batches for different reasons. Check-in stays
  frozen. Review missing decklists in Registrations.
