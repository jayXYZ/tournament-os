# Visiting tournament staff

Use this web workflow for a visiting judge, scorekeeper or coverage helper at
one tournament, including a private event or a convention child. Each person
needs an existing account. The app sends no invitation or email.
[Registration-only events](registration-only.md) do not offer visiting
roles. Only active organization members manage or download those rosters.

1. The helper signs in and opens **Account settings → Event staff → Create
   staff code**. Share the code directly with the trusted organizer. It
   identifies the helper to whoever redeems it and works once for 15 minutes.
   Replacing the code invalidates the old one. It cannot sign anyone in.
2. An Owner or Admin opens the specific tournament's **Settings → Event
   staff**, selects the role, enters the code and assigns it. Verify the
   account name and player number in the list. Access starts immediately.
   Allow one role per person and up to 32 visiting staff per tournament.
3. The helper opens the assignment under **Account settings → Event staff**.
   Bookmark that page for direct access with the same account. Before live
   publication the page shows the event name and role. Once pairings are
   live, search by table or player and work directly at that pairing.
4. To remove access, choose **Revoke access** beside that account. To change
   roles, revoke and use a fresh code. Connected tabs lose their tables and
   unsaved forms. A disconnected client may still show previously received
   information until it reconnects. The server rejects a queued save after
   revocation, even after reassigning the same role.

## Permissions

All three visiting roles can see the tournament name, their own role and
the current published round's name, match structure and draw rule. They see
two-player tables, player-facing names, pending or finished state, played
game scores, drawn games and extension minutes. An award appears without
its reason or type. This internal view works even when public audiences are
restricted. It conveys no right to publish private information.

| Visiting role | Actions on a published, unresolved table                                             | Additional data                                                                                |
| ------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Coverage      | Read only on the staff board. A separate grant enables the controller for one table. | Observed life, games and camera orientation for the granted pairing                            |
| Judge         | Grant the first time extension with a required reason                                | Editable match ID and form version. The judge enters a private reason and cannot read it back. |
| Scorekeeper   | Enter the first played score under the phase's rules                                 | Editable match ID and form version                                                             |

An Owner or Admin can separately grant a Coverage helper the
[phone controller](broadcast.md#follow-play) for a released feature table
in an eligible public tournament. The helper selects **Open controller**
on the staff board and claims the table in one signed-in tab. They can
track observed scores, undo and suggest camera left. The producer decides
what goes on air. The helper cannot publish graphics, retrieve the OBS
URL, correct totals directly or submit official results. Revoking control
leaves the read-only board available. Revoking the visiting assignment
also removes control. Reassigning that role requires a fresh grant.

Names that look like email addresses appear as “Unnamed player”. If a name
is withheld or missing, or the names match, ask an organizer to identify
the players and record the score. The visiting scorekeeper has
no entry form for that pairing. All visitors see the released table number
only. Visitors cannot change assignments or the starting table. Fixed
requests, held changes and numbering settings for future rounds stay private.

Only organization members can correct scores, change or remove extensions,
restore time after removal, adjudicate, mark or reopen an empty table, run
rounds or manage entries. A scorekeeper can still report a result at an
empty table. Any result clears the flag automatically. Visitors cannot see
the flag or the accompanying note.

Visitors gain no access to held pairings, other rounds,
standings, registration details, private notes, decklists, conduct history,
attendance, contact or payment data, staff lists, invitations, the journal,
organization venues, the parent convention or sibling events. Ordinary
public and player access follows the existing rules independently.

A visiting judge needs active organization membership to use
[Check decklists](decklist-legality.md#check-a-table-on-the-web).
Ask an organization member to inspect private lists. Granting organization
membership gives access to every event in the organization.
See the [web deck-check rehearsal](deck-check-rehearsal.md) for the handoff,
live corrections and revocation checks.

Owners, Admins and Staff retain their organization-wide event powers.
Only Owners and Admins can manage assignments. Existing active members
already have event access and cannot be added as visitors. If a helper later
joins the organization, manage each grant independently. Removing one does
not remove the other.

Before assigning anyone, check the roster for guest or unclaimed entries.
An account check cannot detect a helper competing under an unlinked name
or email. Do not assign anyone playing in the event.

Accounts linked to confirmed entrants cannot be assigned. Confirmation suspends
an existing assignment, including after a drop or elimination, while the
entry remains confirmed. The organizer can still revoke it. Archive and
pending cleanup block visiting access. Completion, cancellation, test reset
and deletion retire assignments. Ask an organizer to handle any correction
or changed table. Refresh the pairing before retrying a refused save.

The [event journal](audit-policy.md) records individual assignments,
revocations and the actual actor and role for staff actions. Never put a
staff code in a reason or an event description.
