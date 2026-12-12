# F7 · Owner, Admin and Staff

**Draft for review · First batch · Audit workflow 23**

One organization membership covers every current and future tournament,
including private tournaments and convention children. A store can add a
staff member once and have them run any event without assigning them to
individual tournaments.

## Three organization roles

Each role includes the permissions of the role below it.

| Role      | What the role adds                                                                                                                |
| --------- | --------------------------------------------------------------------------------------------------------------------------------- |
| **Owner** | Exclusive authority to archive or delete the organization.                                                                        |
| **Admin** | Organization management, including the profile, membership invitations and payment administration.                                |
| **Staff** | All tournament operations across the organization, including creating, editing, running, cancelling and deleting eligible events. |

Judge, head judge and scorekeeper describe jobs at the venue. They do not
require separate roles. Defer custom organization charts and per-action
permission settings.

## Where the boundary falls

- **Event operations** include convention and child-event management,
  registration, entry fees, check-in and overrides, decklist settings and
  corrections, held printing, pairing and publication, scoring, time
  extensions, rewind and completion. All three roles can perform them.
  Staff can remove an entrant or cancel an event even when that action
  triggers an automatic refund under the event's existing policy.
- **Organization administration** includes editing the workspace profile,
  inviting Admin or Staff members, revoking invitations, connecting or
  changing the payout account and opening the payment dashboard. Treat
  manual payment recovery, including payout retries, as organization
  payment administration even when the button appears in event settings.
  Owner and Admin have this access. Staff do not.
- **Organization closure** requires Owner. An Admin may edit the profile
  but cannot archive the workspace. This restriction applies to deletion of
  the organization itself. It leaves the existing event deletion rules in
  place. F7 does not introduce an organization hard-delete feature.

## Membership and enforcement

1. The creator is Owner. Keep the Admin and Staff invitation choices. Only
   Owner and Admin can issue or revoke invitations. Show the pending state
   described in [F6](F6-results.md). Invitations cannot grant ownership,
   demote an active member or change an existing role. Ownership transfer
   remains separate.
2. On acceptance, grant organization-wide access at the selected level.
   A pending invitation grants no access. Require active membership in the
   organization that owns the affected record. Derive that organization
   from the event, round, match or registration on the server.
3. Apply the same rules to controls, direct links, reads and mutations.
   Recheck access on every operation, including from an already-open tab.
   Loss of staff access leaves independent public or player access intact.
   Record the acting member for event operations under the existing audit policy.

## Changes from the current implementation

Keep the [existing three roles and invitation choices](../../../packages/shared/src/organizer-utils.ts).
Separate the archive check from profile editing on both the server and in
the [profile UI](../../../apps/web/src/components/organizer-workspace/organization-profile-view.tsx).
Today an Admin can archive and only an Owner manages payments. F7 moves
archive to Owner alone and extends payment administration to Admin.

Update the [archive instructions](../../organization-archive.md),
[payment documentation](../../payments.md) and [refund runbook](../../refund-recovery.md)
when the change ships. All lifecycle, settlement and deletion safeguards
remain in force. No role migration or new event assignment table is needed.

## Acceptance tests

- [ ] Each role can manage two existing tournaments, a new private event and
      a convention child without assignments. Include attendance overrides,
      held printing, deck correction, scoring, rewind and eligible event deletion.
- [ ] Owner and Admin can edit the profile, invite either Admin or Staff
      and revoke pending invitations. Staff cannot do so through the UI or
      a direct request. No invitation grants Owner or changes an active role.
- [ ] With mocked payments, Owner and Admin can manage the account and retry
      settlement. Staff can configure tournament fees and trigger ordinary
      policy refunds without access to the organization's payout controls.
- [ ] Admin can save profile changes but cannot archive, including by direct
      mutation. Staff cannot archive either. Owner can archive only after
      closing events and settling payments. Test deletion under the same
      role restriction if an organization deletion operation exists.
- [ ] Deny pending invitees, inactive members and outsiders. Test an Admin
      in one organization who is Staff in another. Swap event IDs and revoke
      access during an open form. Verify server refusals and UI recovery.
