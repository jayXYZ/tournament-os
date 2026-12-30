# Qualifier registration fields

Use synthetic entries only during the pilot. Enable these fields only when
a tournament needs an entry check. The app checks the shape of a publisher
ID and records a player's confirmation of eligibility. It does not verify
publisher membership, adjudicate eligibility or submit a report.

## Set up and admit players

1. In the draft's **Settings**, describe the applicable publisher and
   eligibility rules in the event details. Keep those rules stable for
   everyone who applies. Avoid collecting documents, birthdates, addresses
   or explanations. Never put private answers in names, notes, reasons,
   screenshots, activity or support tickets.
2. Under **Registration fields**, choose **Off**, **Optional** or **Required**
   independently for **Publisher ID** and **Eligibility confirmation**.
   Both start off. Save before publishing or adding players. Unsaved field
   selections replace the Publish button with a reminder in Settings.
   Review the saved settings before publishing a copy. A copied event starts
   with no entries, answers or sharing decisions.
3. Use IDs such as `SYN-0042`. Enter 3–32 ASCII letters, digits or hyphens,
   starting with a letter or digit. Surrounding spaces are trimmed. Date-shaped
   numeric IDs with hyphens are rejected. Leave optional answers blank if
   unavailable. Eligibility accepts a positive confirmation only.
   An unchecked optional box makes no statement.
4. For **Add guest**, **Enroll player**, late entry or reversing a rejection,
   use only answers the player supplied for this event. Verify the entry
   and any email carefully. Enter the name and email before the answers.
   Editing either identifier clears the publisher ID and confirmation.
   For a cancelled entry, open **Manage → Re-enroll by email**, confirm
   the current address and enter fresh details.
   Anyone who later claims the seat legitimately
   gains control of these answers. Naming a guest does not change them.
   For [CSV import](entrant-import.md#qualifier-fields), use the event
   template. Check the column mapping before confirming. A file cannot
   grant access to answers. If an entry is rejected or cancelled again,
   reopen its current review before submitting replacement answers. A
   form from a previous review cannot recreate the erased filing.
5. Players enter details when registering or applying. With the
   [automatic waitlist](invitation-email.md#automatic-waitlist) enabled,
   web and native collect them when requesting entry, even at capacity.
   Native applicants can read the event details as plain text before
   confirming eligibility. A paid offer uses this same filing.
   Without the automatic waitlist, direct paid entry collects details
   on the web before Checkout. The native payment handoff carries no
   answers. Standard fee, capacity,
   approval, badge, invitation, late entry and refund rules still apply.

## Claim an existing seat

If enrolled by email, sign in with the matching account. Sign-in can claim
the seat automatically. If **Claim your seat** appears, use it to link the
existing registration. Claim never asks for answers or starts a payment.
It cannot replace a cancelled entry. To register again after cancellation,
supply the required fields again and follow the current admission rules.
If a withdrawal occurs while a form or Checkout request is in flight, the
server refuses the old filing. Review the latest entry before trying again.

A Claim gives the holder control of the original filing, including any
staff or CSV answers. It leaves sharing off. Repeated sign-ins, registration
and checkout retries preserve a player's later choice, including revocation
or deletion. Checkout retries reuse the original filing even when the
client resends an old form. An empty optional filing stays empty. If the form changes to
**Claim your seat** while you type, the app discards the unsent draft.
If staff enroll you while you submit the form, the existing seat and its
original answers also take precedence over the draft. Check the details
after Claim and contact the organizer privately if they are wrong.

The [Guest Claim policy](adr/0002-participant-identity-and-guest-claim.md)
assumes the identity provider verifies email addresses. The
[Claim implementation](../packages/backend/convex/model/users.ts)
accepts an absent verification flag and rejects an explicit false.
Confirm the provider enforces verification before using real data. A
mistyped address can hand the seat and answers to the wrong account.
Check the address before enrollment. An account that later acquires the
old address cannot use it to access a previously claimed filing.

## Sharing and deletion

Open **My registration details** on the web event page, native join screen
or native Match tab. The account holding this entry can review its own
answers. **Share with organization owners** grants all current active
owners of this organization read access to the submitted fields for this
event. It is optional and starts off, including after a staff enrollment
or claim. There is no sharing grant in the admission API. Only the holder
can opt in. **Stop sharing** revokes owner reads. **Delete answers** erases
the record permanently. Neither action changes the seat or payment.

Owners can open **Registrations → Manage → View shared registration details**.
The server checks membership and role on each read. Staff and visiting
roles confer no access. The person entering a value necessarily sees their
own input. Once submitted, even an owner needs player consent to read it.
For a guest's deletion request, an owner can use **Delete staff-entered
answers** here without seeing values. This also works after a claim.
Every staff filing gets the same single-use removal control, even when
all fields were blank or the player already deleted the answers. The
control cannot reveal an optional confirmation or delete a later filing.
It does not reveal account linkage or permit deleting self-filed answers.
Confirm the request outside the app without collecting new identifiers.

## Standings review

Releasing standings never shares registration answers. Keep private values
out of names and printed materials. With **After staff review** enabled, an
import can change the staff standings while players still see the earlier
approved field. A later Claim does not publish the new entrant's ranking.
A change to an account name updates displayed standings. So does a Claim,
which replaces any name staff gave the entry. Check the latest preview
again after an import, a Claim or a rename. A rewind revokes the reopened round's approval. Review and
release its replacement separately.

## Data lifetime and limits

- A private row belongs to one filing. The server checks both its unique
  ID and decision revision on player changes. Admission, claims and retries
  cannot grant consent. A separate completion flag on the registration
  lets the same application proceed through waitlisting, approval, a badge
  comp, payment retries and settlement after erasure. It records no values.
- Withdrawal, cancellation of an entry, checkout expiry that cancels an
  entry, and rejection erase the answers and consent in the same transaction.
  Re-entry, restoring a cancelled entry and reversing a rejection require a
  new filing. A competitive drop, disqualification or elimination keeps the
  same confirmed entry. The holder retains control until event closure.
- Event completion, cancellation, reset or deletion blocks reads immediately.
  Archive and cleanup jobs delete rows in bounded batches. A scheduled check
  also follows the event date weekly, including postponements. An unclosed
  event expires answers seven days after the later of scheduled start and
  filing. Moving the event earlier past that deadline can take until the
  next weekly check. A hard scheduling limit of 365 days from filing covers
  one annual qualifier cycle and bounds repeated postponements. Physical
  cleanup depends on the scheduler running. A stale job cannot erase a new
  filing. Close events promptly.
- This policy supports early registration and multi-month waitlists.
  For events that run longer than a week or open more than a year ahead,
  the fallback can delete answers while the event is still active. There
  is no in-place correction or recovery after erasure. Do not cancel a paid
  seat just to change an answer. Review discrepancies privately with staff.
- Ordinary registration, standings, results, export and activity views
  have no answer fields. Keep them out of F2 and roster exports. No values
  or consent go to a payment gateway, publisher or delivery service.
  Erasure covers application records. It cannot recall information already
  viewed, remove local source files or guarantee infrastructure backup
  deletion. Input validation cannot detect every misuse of an ID field.
- The app keeps an event-specific digest of each address staff enroll
  before play to block delayed submissions after an email change. Cleanup
  after closure or cancellation removes these records. Competitive
  [CSV imports](entrant-import.md#how-seats-are-handled) retain a separate
  email digest on the registration. Neither digest grants access.
- CSV preview shows the mapping and errors without returning private cells.
  Confirmation checks the whole file again. Skipped duplicates leave the
  existing filing and its sharing decision untouched. A reused cancelled
  registration gets a new private filing if answers are supplied.
