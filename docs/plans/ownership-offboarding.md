# Handing over an organization and removing team access

Proposal for [§3](../../TODO.md#3-player-identity-and-admission). The goal is
to let an Owner leave without stranding a live event or its payments. Custom
roles and organization charts are out of scope.

## What works today

Checked against `dev/pilot-readiness` at `140d5066`. [CONTEXT](../../CONTEXT.md)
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

Keep at least one active Owner membership in each organization, including
while archived. Count distinct accounts in that organization. Pending
offers, invitations, inactive rows, Admins and event assignments never
count. Require an active workspace for team changes. If the sole Owner
cannot sign in, stop and escalate to the platform operator for identity
review. This proposal grants no override or automatic succession.

1. **Offer.** An active Owner selects a different active Admin of the same
   organization. If needed, invite an Admin first and wait for activation.
   Explain that Admin already includes payment access. Show both accounts,
   the workspace, the deadline and the outcome. The sender chooses to stay
   as Admin or leave on acceptance. Keep one pending offer per organization.
   Bind it to both account and membership IDs, their access revisions, the
   workspace revision and the chosen outcome. Sending confers no rights.
2. **Review.** Only the named Admin can explicitly accept or decline in the
   app. The sender can cancel. Changing the terms requires a new offer.
   Sign-in, email possession and opening a link cannot accept. Set a finite
   server deadline on issue. At or after it, expire the offer even if cleanup
   has yet to run. Check time in the mutation and retire expired offers
   before allowing a replacement.
3. **Accept.** In one Convex mutation, authenticate the caller, load the
   pending offer by ID and recheck its deadline, organization, participants,
   roles, active statuses and revisions. Promote the recipient to Owner,
   apply the agreed Admin role or full removal to the sender, check the
   resulting Owner set, mark the offer accepted and append the audit entry.
   Commit together or roll back everything. Remaining as Admin retains
   Stripe and invitation powers. Choose removal for a clean exit.

Serialize offer changes through the organization. Require the expected
workspace revision on commands, including issue, cancellation and decline.
Bind the offer to the revision **after** issue. Advance it on each offer
transition and archive. Advance each affected membership's access revision
on role or status changes. Invalidate pending offers on either participant's
access change or archive in the same transaction. Restoration and rejoining
cannot revive them. Racing commands must recheck after a conflict. Only
one terminal transition wins. A stale request prompts a refresh and never
repeats a role change or audit entry.

### Keeping payment recovery available

Allow a handover or removal while events are live or money is unsettled.
Before acceptance, have the Admin review open orders, refunds, disputes
and blocked payouts with the Owner and confirm responsibility for follow-up.
Show links to event settings and [refund recovery](../refund-recovery.md).
The incoming Owner can continue recovery even if every Admin leaves.
Escalate unresolved disputes to the platform operator.

Keep the same organization, connected account, payout destination, holds
and scheduled work. A role change neither settles money nor transfers
control of an external Stripe account. Review external dashboard access
separately, including already issued links and sessions. Keep the existing
archive checks. Review departures **before archive** since retained members
can still see permitted history and regain management on restoration.

## Proposed offboarding

An active Owner can remove an Admin or Staff member. Admins and Staff can
leave themselves. An Owner must use handover to leave. Reject direct Owner
removal or demotion, including by another Owner. Apply the same last-Owner
check to every path that could revoke membership, including any future
account closure. Recheck actor and target against the same organization,
expected roles and access revisions in the write. Use the following steps
for removal, voluntary departure and departure at acceptance.

- **End access.** Mark the membership inactive and advance its access
  revision atomically with the revocations and audit. Check current rights
  on every protected read and write, including direct links and payment
  actions. Bind queued writes to the access revision they started with so
  rejoining cannot validate an old form. Clear managed views, cached team
  data and subscriptions on access loss or reconnect. Offline copies may
  remain visible until reconnect. Keep the account signed in for other
  organizations, public pages and independent player or badge rights.
- **Close invitation paths.** Invalidate pending team invitations issued
  by the departing member and those addressed to their current account
  email. Guard against changed addresses too. Give new invitations a
  monotonic organization sequence and record the last issued sequence at
  departure. Reject older or equal invitations for that account at
  activation, regardless of email. Bind invitations to the issuer's
  membership tenure so departure permanently invalidates their pending
  invitations. Check validity on listing, refresh, resend, delivery and
  acceptance. Skip queued mail. Already sent mail can still open sign-in,
  but cannot restore access. Keep unrelated invitations and accepted history.
  Require a fresh invitation to rejoin with its stated role. Reject
  issuance from a form opened before the latest departure in the team.
- **Preserve history.** Leave event ownership, registrations, badges,
  results, rulings, payments, personal player invitations and previous
  actor attribution intact. Losing team access ends membership-based
  private history access. Never rewrite earlier actions as the successor's.

### Dependency on event staff (F22)

At the checked base, `feat/pilot-event-staff` was unmerged. Its guide,
model and tests at `ee75521c` give Owners and Admins control of single
tournament assignments. A visiting Judge can grant a first extension,
a Scorekeeper can enter a first score and Coverage can read the board.
An active team member cannot be assigned, but a visitor can later join the
team and keep an independent grant. Revoking one grant leaves the other.

If F22 lands, reconcile with its merged rules before shipping offboarding.
For full departure, show and invalidate **all** that person's visiting
assignments in this organization, including suspended ones. Check an
organization and account revision on each grant so the cutoff takes
effect immediately even if individual cleanup and event journal entries
need batches. Reject stale assignment forms and require a new code issued
after departure for reassignment in this organization. Leave other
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
  once events close and money settles in a single-Owner fixture. Force an
  audit failure and verify complete rollback.
- Try a wrong account, another organization, a pending or inactive Admin,
  Staff and self-transfer. Race two offers, acceptance against cancellation,
  decline, departure and archive. Test the exact deadline, duplicate
  acceptance and rejoining. Assert one outcome and an active Owner.
- Race departures and stale demotions against the last Owner. Test two
  workspaces, open tabs, direct links, offline saves and fresh invitations.
  Check old addresses, queued mail and concurrent invitation acceptance.
  If activation wins first, retain the accepted member and flag them for
  review. If the issuer leaves first, deny activation.
  Verify unchanged player access and original journal attribution.
- Exercise a blocked payout, parked refund and dispute through handover.
  In a separate settled, archived fixture, simulate a late payment.
  Verify recovery access for the successor and no revival of removed
  members or offers.
- With F22, test a visitor who joined the team, a suspended grant, sibling
  tournaments and an old score form after removal and reassignment.
