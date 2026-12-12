# F3 · Check in arrivals before round one

**Draft for review · Milestone 1 · Audit workflow 6**

A store has 17 confirmed players. Sixteen have arrived. The scorekeeper
needs to find the last player and the organizer must decide whether to
include them before the first pairings go out. Registration, payment, a
convention badge and a player meeting each establish different facts.

**Decision for review** — Offer optional staff-run check-in, off by default.
When enabled, every active entrant needs either a recorded arrival or an
explicit organizer decision to include them. Never infer a drop, refund or
match loss from missing attendance. Player self-check-in is deferred.

## Staff workflow

Owner, Admin and Staff can perform all organizer actions below, including
attendance overrides, for any event in their organization.

1. An organizer enables check-in during setup or registration before the
   first meeting or pairing. Show the setting and current totals on Overview
   and Registrations. Confirm disabling it if decisions already exist.
   Retain the audit history. Re-enabling restores still-valid decisions.
2. Staff search by name or existing roster identifier, confirm the right
   entry and select **Check in** or **Undo check-in**. Show attendance next
   to registration status. Provide a full-roster **Awaiting check-in** filter
   that works with paging and search. Announce changes to keyboard and
   screen-reader users. Never identify a guest by a public email.
3. The first meeting and first pairing show the unresolved count and link
   back to that filter. An organizer can **Include without check-in** for
   one entrant with a reason, undo that decision or use the existing removal
   flow with its payment consequences. Overrides remain distinguishable from
   physical arrivals. All three roles can undo or replace an override.
   No bulk removal.
4. Show three totals that add up to the active field. For example, 16
   checked in, one included by override and zero awaiting. This clears only
   the attendance condition. A missing name still blocks the start.

## Rules and integration

- Store attendance per tournament registration. Eligible means confirmed
  and active. A new seat, including an approved waitlist promotion, starts
  unchecked. A guest claim that keeps the seat keeps attendance. Leaving
  the field invalidates attendance for re-entry. A convention check-in
  never checks someone into a child tournament.
- Use the same server rule for the first [meeting and progression](../../../packages/backend/convex/model/progression.ts)
  checks, including direct start and advance. Re-evaluate the live field
  when pairing even if a meeting already happened. Attendance changes never
  rewrite a seating snapshot. Later phases have no additional attendance gate.
- Staff can update attendance while registration is open. Freeze it on
  start or cancellation. A round-one rewind that reopens registration
  restores review for the current field and keeps valid decisions on the
  same active seats. F8 owns admission once play has started.
- Check [active membership](F7-permissions.md) in the event’s organization at write time.
  Record actor, time, entrant, transition and any override reason in the
  [event journal](../../audit-policy.md). Repeating the same action is a
  no-op. Reject a stale undo that would erase a different staff decision.
  Keep attendance and reasons out of public and player projections.

## Acceptance tests

- [ ] With check-in off, existing sign-up, player meeting, bracket-first
      and Swiss start flows work unchanged. With it on, 16 of 17 arrivals
      block both meeting and start until the last entry is resolved.
- [ ] A pending, waitlisted, rejected or cancelled row cannot be checked in.
      A late pre-start confirmation after meeting seating blocks pairing.
      Check-in never counts as a seat purchase or changes a refund.
- [ ] Cover name-only guests, email claims, duplicate names, an override
      without a name, removal and re-entry, and rewind followed by a new seat.
- [ ] Race two staff actions and the start mutation. Verify totals and one
      audit row per actual change. Refuse mismatched registration and tournament IDs, revoked
      access and a write after start. Test a missing entrant beyond page one.
