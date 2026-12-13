# F10 · Warnings, penalties and private conduct history

**Draft for review · Milestone 2 · Audit workflow 24**

A judge issues a warning at table seven. The next judge needs to see what
happened and whether the ruling was corrected. The warning changes neither
the score nor the player's status. If a ruling carries a match loss, staff
should enter the consequence once and be able to trace it to that ruling.

## Record a formal warning or penalty

Routine questions and informal advice need no record. Staff can grant
time, correct a score or record a no-show without opening this form.
Only an explicit decision to issue a formal warning or penalty creates
a conduct record.

1. Choose **Record warning or penalty** in the Pairings match menu and
   select the player, or open the same form from a row in Registrations.
   Confirm the event, player and table, especially for guests with identical
   names. Offer **Conduct history** separately. Show this tournament first
   and load prior events only on explicit request.
2. Select a category (game play, tournament procedure, conduct or other).
   Describe the infraction, choose severity and penalty, and record the
   ruling and any remedy in private notes.
   Carry over round, match and table when launched from a table. Allow an
   event-only record. Validate every reference against the entrant and event.
3. Preview the effect. A warning has none. For a match loss or DQ, show
   the [F9](F9-adjudication.md) confirmation and its exact consequences.
   Save the ruling and action together or neither. If staff already issued
   the action, allow linking its matching audit event or revision once
   without applying it again. A DQ can have no match revision.
4. Show actor, time, event, context, ruling and linked outcome. Correct a
   mistake by appending an amendment or void with a reason. Preserve the
   original and mark what superseded it. A wrong player requires voiding
   and recording against the right player. A conduct edit cannot change
   a result, restore participation or reopen a completed tournament.

Record new rulings during play. Allow private factual corrections after
completion. Show when the linked result has since been corrected or its
round rewound. Use F9 separately for an eligible score correction. Keep
historical context even when a table disappears. Defer automated upgrades,
game-level or deferred penalties, appeals and external reporting.

## Proposed privacy and retention rules

- Anchor history to the durable [Participant](../../../CONTEXT.md#participation)
  and retain the source registration and tournament. A successful guest
  Claim carries history forward exactly once. Never join records by name
  or email. Unmerged guests remain separate.
- Allow active Owner, Admin and Staff to inspect history only for an entrant
  in a tournament they manage. Limit prior events to the same organization,
  including its convention children. A shared convention, an invite link
  or membership in two organizations never combines their histories.
- Keep details behind an explicit, paginated history request. Audit each
  access with actor, time, subject, organization and scope, including an
  empty lookup. Avoid generating audit entries on reactive refresh.
  Recheck access for every page and edit. Clear open details on revocation.
- Keep the general event journal to a minimal staff action reference.
  Store sensitive content and access records separately. Never copy notes
  into public or player responses, profiles, printouts,
  telemetry, error text or URLs. Keep F9's competitive record independent.
- **Retention proposal for review.** Keep private history, amendments and
  access records during play and for 12 months after completion or
  cancellation. Hide expired records immediately and purge in bounded
  batches. An eligible hard deletion purges the event's private records
  with it. Expiry must leave scores and placements intact. Confirm the
  period before storing real conduct data.

## Acceptance tests

- [ ] Grant time and correct a score without creating a conduct record or
      loading private history.
- [ ] Issue and amend a warning. Verify unchanged score, timer, pairing,
      participation, standings, completion and rewind eligibility.
- [ ] Issue a match loss during play and a DQ between rounds. Race a report,
      retry, link an existing award and void a ruling. Verify atomic failure,
      one consequence per decision and visible correction history.
- [ ] Exercise guest Claim, duplicate names, a collision, convention
      children, cross-organization access and a revoked open panel. Inspect
      response fields and access records, including pagination.
- [ ] Test retention just before and at expiry, repeated cleanup and test
      event deletion. Check that private text cannot be recovered from the
      general journal or Player View.
