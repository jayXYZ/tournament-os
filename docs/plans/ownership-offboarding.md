# Handing over an organization and removing team access

Proposal for [§3](../../TODO.md#3-player-identity-and-admission). The goal is
to let an Owner leave without stranding a live event or its payments. Custom
roles and organization charts are out of scope.

## What works today

Checked against `dev/pilot-readiness` at `e86296d8`. [CONTEXT](../../CONTEXT.md)
points to [F7](../../TODO.md#5-judge-operations-and-player-conduct) for
organization permissions.

- Creating a workspace gives its creator an active Owner membership. The
  [team operations](../../packages/backend/convex/organizations.ts) expose
  no transfer, role editor, removal or leave action.
- Active Owners, Admins and Staff can run all the organization's events,
  including private tournaments, conventions and their children. All can
  delete eligible events and trigger automatic refunds. Only Owners and
  Admins manage the profile, team invitations, Stripe access and manual
  [payment recovery](../payments.md#organization-permissions).
- Owners and Admins can invite either Admin or Staff and revoke pending
  invitations. At sign-in or profile refresh, a matching eligible
  invitation can activate a pending or inactive membership. It
  expires against an active membership without changing its role. See
  [invitation acceptance](../../packages/backend/convex/model/users.ts) and
  [its tests](../../packages/backend/convex/organizationInvitations.convex.spec.ts).
- Only an Owner can [archive](../organization-archive.md), after closing
  events and settling payments. Archive preserves memberships and permitted
  direct views of private history. It blocks management, invalidates pending
  team invitations and stops pending mail. A new payment hold, such as a
  late charge needing a refund or a matching dispute, can restore management
  for retained active members. Old invitations stay invalid.

The [role tests](../../packages/backend/convex/organizationRoles.convex.spec.ts),
[archive tests](../../packages/backend/convex/organizationArchive.convex.spec.ts)
and [payout tests](../../packages/backend/convex/paymentsPayouts.convex.spec.ts)
exercise these boundaries. Removal tests simulate loss of membership.

## Proposed handover

Creation gives the organization one Owner. Handover replaces that Owner.
Require exactly one active Owner membership before and after each team
change. Archive and restoration preserve that membership. Pending offers,
invitations, inactive rows, Admins and event assignments never count.
If the count is wrong or the Owner cannot sign in, stop team changes and
escalate to the platform operator for review. This proposal grants no
override or automatic succession.

1. **Offer.** An active Owner selects a different active Admin of the same
   organization. For a new member, invite them as Admin and wait for
   activation. Existing Staff would have to leave and rejoin via a fresh
   Admin invitation, losing access in between. Direct promotion is outside
   this proposal. Explain that Admin includes payment access. Show both accounts,
   the workspace, the deadline and the outcome. The sender chooses to stay
   as Admin or leave on acceptance. Keep one pending offer per organization.
   Bind it to both account and membership IDs, their access revisions, the
   workspace revision and the chosen outcome. Sending confers no rights.
2. **Review.** Only the named Admin can explicitly accept or decline in the
   app. The sender can cancel. Changing the terms requires a new offer.
   Sign-in, email possession and opening a link cannot accept. Set a finite
   server deadline on issue. At or after it, expire the offer even if cleanup
   has yet to run. Schedule expiry for the displayed status. Check time
   in every decision mutation and retire expired offers before replacement.
3. **Accept.** In one Convex mutation, authenticate the caller, load the
   pending offer by ID and recheck its deadline, organization, participants,
   roles, active statuses and revisions. Promote the recipient to Owner,
   apply the agreed Admin role or full removal to the sender, check the
   resulting Owner set, mark the offer accepted and append the audit entry.
   Commit together or roll back everything. Remaining as Admin retains
   Stripe and invitation powers. Choose removal to end team access.

Serialize offer changes through the organization. Require the expected
workspace revision on commands, including issue, cancellation and decline.
Store the revision that results from issuing the offer. Advance it on each offer
transition and archive. Advance each affected membership's access revision
on role or status changes. Invalidate a pending offer in the same
transaction that archives the workspace or otherwise changes either
participant's access. Restoration and rejoining cannot revive the offer.
Racing commands must recheck after a conflict. Only one terminal
transition wins. A stale request prompts a refresh and never
repeats a role change or audit entry.

### Keeping payment recovery available

Allow a handover or removal while events are live or money is unsettled.
Before acceptance, have the Admin review open orders, refunds, disputes
and blocked payouts with the Owner and confirm responsibility for follow-up.
Show links to event settings and [refund recovery](../refund-recovery.md).
The incoming Owner can continue recovery even if every Admin leaves.
Escalate unresolved disputes to the platform operator.

If Stripe is connected, the incoming Owner should verify the account
representative and who controls the Express login and payout bank account
before accepting. Resolve any mismatch in Stripe or with the platform
operator first. The app cannot replace the [connected account](../payments.md#architecture).
Handover leaves the payout destination, holds and scheduled work unchanged.
Payouts could still reach a departing person's bank. Removing a team member
does not revoke independent Stripe access. Review existing dashboard links
and sessions separately.

Keep the existing archive checks. Complete departures **before archive**.
This proposal blocks team changes in archived workspaces, including
leaving and removal. Retained members can still see permitted history
and regain management on restoration. Escalate urgent access concerns
to the platform operator. There is no manual unarchive.

## Proposed offboarding

An active Owner can remove an Admin or Staff member. Admins and Staff can
leave themselves. An Owner must use handover to leave. Reject direct Owner
removal or demotion outside acceptance. Apply the same last-Owner
check to every path that could revoke membership, including any future
account closure. Recheck actor and target against the same organization,
expected roles and access revisions in the write. Use the following steps
for removal, voluntary departure and departure at acceptance.

- **End access.** Mark the membership inactive and advance its access
  revision atomically with the revocations and audit. Check current rights
  on every protected read and write, including direct links and payment
  actions. Bind queued writes to the access revision they started with so
  rejoining cannot validate an old form. This requires checking every
  organizer form and its server mutation. Clear managed views, cached team
  data and subscriptions on access loss or reconnect. Offline copies may
  remain visible until reconnect. Keep the account signed in for other
  organizations, public pages and independent player or badge rights.
- **Close invitation paths.** Invalidate pending team invitations issued
  by the departing member and those addressed to their current account
  email. Show the affected count to the Owner before confirming removal.
  Preserve the archive check on `invitationEpoch`. Separately, number
  new invitations in issue order within the organization and record the
  last issued number at departure. At activation, reject invitations at or
  below that number for the departing account, regardless of email. Bind
  invitations to the issuer's continuous membership so leaving and rejoining
  cannot revive them. Check validity on listing, refresh, resend, delivery and
  acceptance. Skip queued mail. Already sent mail can still open sign-in,
  but cannot restore access. Keep unrelated invitations and accepted history.
- **Rejoin by fresh invitation.** Advance a team departure counter on each
  exit. Require the latest counter when issuing or changing invitations so
  an old form cannot grant access again. If a pending invitation predates
  the latest departure, an explicit re-invite or role change must expire
  it and issue a new number, even for the same address and role. Bind the
  replacement to the current issuer's membership. Resending mail alone
  never changes the number or restores a revoked invitation.
- **Preserve history.** Leave event ownership, registrations, badges,
  results, rulings, payments, personal player invitations and previous
  actor attribution intact. Losing team access ends membership-based
  private history access. Never rewrite earlier actions as the successor's.

### Dependency on event staff (F22)

At the checked base, `feat/pilot-event-staff` was unmerged. Its guide,
model and tests at `8fb89ec9` give Owners and Admins control of single
tournament assignments. A visiting Judge can grant a first extension,
a Scorekeeper can enter a first score and Coverage can read the board.
An active team member cannot be assigned, but a visitor can later join the
team and keep an independent grant. Revoking one grant leaves the other.

If F22 lands, reconcile with its merged rules before shipping offboarding.
We propose one exception to independent grants. A full departure, whether
voluntary or initiated by the Owner, should also end visiting access so an
old assignment cannot reopen private tables. Show and invalidate **all**
that person's visiting assignments in this organization, including suspended
ones. Check a revision specific to the account and organization on each
grant so the cutoff takes effect immediately. If cleanup needs batches,
write each grant removal and its event journal entry together. Reject stale
assignment forms and require a new code issued after departure. Leave other
organizations and other visitors alone. A single event revocation must
still leave team access intact. Staying as Admin is not a departure.

## Proposed audit and verification

Keep a separate organization access log, visible to active Owners in the
active workspace. Append each committed offer, cancellation, decline,
expiry, invalidation, acceptance and departure with server time, organization,
actor or system, affected accounts, offer ID when applicable, outcome,
before and after roles and statuses, and revocation scope. Record expiry
once when finalized. Omit emails, secrets, links and payment details.
Refused requests and retries append no change. Keep the existing
[event journal](../audit-policy.md) for event actions.

Use isolated identities, fake time, disabled delivery and mocked payments
for these future acceptance tests.

- Accept each outcome during play. Check that only the successor can archive
  once events close and money settles. Force an audit failure and verify
  complete rollback.
- Try a wrong account, another organization, a pending or inactive Admin,
  Staff and self-transfer. Race two offers, acceptance against cancellation,
  decline, departure and archive. Test the exact deadline, duplicate
  acceptance and rejoining. Assert one outcome and an active Owner.
- Reject direct Owner removal and self-departure. Race removal of the
  recipient against acceptance. A stale removal must fail after promotion.
  Reject fixtures with zero or multiple active Owners. Test two
  workspaces, open tabs, direct links, offline saves and fresh invitations.
  Check old addresses, queued mail and concurrent invitation acceptance.
  Re-invite a former address with the same role and with a changed role.
  Only the replacement invitation should work for the returning account.
  If activation wins first, retain the accepted member. If the issuer
  leaves first, deny activation.
  Verify unchanged player access and original journal attribution.
- Exercise a blocked payout, parked refund and dispute through handover.
  In a separate settled, archived fixture, simulate a late payment.
  Verify recovery access for the successor and no revival of removed
  members or offers.
- With F22, test a visitor who joined the team, a suspended grant, sibling
  tournaments and an old score form after removal and reassignment.
