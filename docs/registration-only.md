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
4. In **Overview**, select **Close registration** and confirm. Resolve pending
   and waitlisted entries first. Even an empty roster can close. Closing is
   permanent and stops sign-ups, withdrawals, enrollments and admission
   decisions. Find the event again under **Completed** in the organizer
   Status filter. Registrations and Activity stay available. Participants
   can return by event link, and the event leaves their active list.
5. If the event is called off, choose **Cancel event** instead. This keeps
   the admission history, ends outstanding applications and prevents further
   downloads. Published events cannot be deleted. Close, cancel or remove
   unused drafts as appropriate before [archiving](organization-archive.md).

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

- F21 cloning should use the standalone creation path for this format and
  start with fresh codes and no entries. Never synthesize phases.
- F22 visiting staff assignments should grant no download permission by
  default. Keep the organization membership check on export.
- F18 import should use the existing admission gates, check capacity and
  prevent duplicates. This display-name CSV has no durable identity field
  and cannot serve as a round-trip import.
