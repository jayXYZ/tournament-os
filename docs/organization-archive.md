# Archiving an organization

Only the Owner can archive a workspace after closing every tournament and
convention and settling payments. The archive form links to the first
blocking event, even outside the workspace history list. It shows payment
work first. A refusal leaves the workspace and registration rules unchanged.
Archiving preserves memberships, event history and player records. It removes
management access, including in open tabs. Existing permissions to view
event pages by direct link and read player records still apply.
Archiving expires pending staff invitations and stops pending email.
A payment-related restoration cannot revive those invitations.

The app has no action to leave a team or remove a member. The
[ownership transfer and offboarding proposal](plans/ownership-offboarding.md)
would require completing departures before archive.

- Finish or cancel each event, including private events, test events and
  convention children. Cancel or delete unused drafts. A convention can end
  while its children are still running.
- Delete unused [registration-only drafts](registration-only.md). For an
  open roster, resolve applications and waitlist tickets, then close
  registration. Cancellation
  ends the event without resolving applications. Download any needed roster
  before archiving. Cancellation and archive both disable downloads.
- Review pending applications and waitlists while registration is open.
  Once an event ends, undecided applications are historical and cannot be
  approved. An unpaid checkout still blocks archive until it closes and its
  pending entry lapses.
- Allow cancelled events to refund players in full, including remaining fees.
  On completed events, wait for payout of any collected entry or badge fees.
  A paid ticket type with no sales does not require a working payout account.
  Open orders, disputes and pending or parked refunds block archive even
  after a payout. An Owner or Admin can [check a refund](refund-recovery.md) or retry
  a blocked or failed payout from event settings or **Organization profile**
  → [Payment exceptions](payments.md#payment-exceptions). The queue shows
  work across closed and active events. An empty queue does not rule out
  an open checkout, a scheduled sweep or a refund still with its executor.

## Recovery and limitations

A late or stray payment that queues a refund restores the workspace, as
does a dispute matching a stored order's charge. Disputes on separate
stray charges cannot be matched this way. The event stays closed.
If a webhook creates a hold during a multi-batch deletion, the next batch
stops. Resolve the payment work before retrying deletion or archive.
A non-test convention with any badge or payment order stays on file even
after settlement. Complete or cancel it before archiving the organization.

An Admin can edit the organization profile and manage invitations and payments.
All three roles can run and delete eligible events. The app has no operation
to permanently delete an organization.

Archive keeps payment history. Hard deletion of an event permanently removes it.
Once a deletion batch removes an order, even if other batches remain, a
late checkout webhook for that order cannot trigger an automatic refund
or restore the workspace. Escalate such charges to the platform operator.

Contact the platform operator for disputes or money still owed after a
refund fails. An unsuccessful refund for a late or stray payment does not
clear the debt. A matching success webhook or a later full refund of
the same charge clears the debt. Each stray charge is tracked separately.
The current integration only records dispute creation. No role or operator has
an in-app override, so a disputed order can block archive
indefinitely, even after external resolution. A successful refund alone
does not prove a dispute closed. There is no manual unarchive.

## Implementation

The archive mutation checks organization and lifecycle indexes and an
organization index of closed events with outstanding payments. Paid events
check for a hold in the closing transaction, before scheduled work runs.
Order updates, refund requests and outcomes, and payout completion recheck
the event in the same transaction. New payment paths must preserve that
invariant. The original payment hold rollout required resetting pre-production
data. The role changes require no migration.
