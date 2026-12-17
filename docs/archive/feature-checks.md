# Historical acceptance scenarios

These scenarios come from the [original proposals](https://github.com/jayXYZ/tournament-os/tree/0d7e775b3c06445a068f9fd9ae995383b04317a5/docs/plans/features)
for F1 and F3–F16. The features merged, and some designs changed during
implementation. Use these cases as regression ideas. Check current rules
and tests before adopting an expected result.

Use the [roadmap](../../TODO.md) for open work, [rehearsals](../rehearsals.md)
for live exercises and [delivery records](../delivery-status.md) for outcomes.

## F1 · Printable event materials

- For 17 Swiss entrants with one bye, print 17 surname-sorted rows,
  eight tables and eight slips while held. After reporting one or all
  tables, reprinting still yields eight slips.
- Confirm “Zoe Adams” precedes “Alex Young”. Cover “Adams, Pat”,
  single names, duplicate names, accented and long names and redaction.
- Print a held Top 8 and its slips. Verify public and player views
  remain unchanged and the Swiss printout reveals no cut. Publish without
  reprinting and compare the released pairings with the paper copies.
- Test re-pairing, rewind, revoked access, cross-organization requests
  and a filtered multipage field. Check print previews on Letter and A4
  and verify keyboard access.

## F3 · Check in arrivals before round one

- With check-in off, existing sign-up, player meeting, bracket-first
  and Swiss start flows work unchanged. With it on, 16 of 17 arrivals
  block both meeting and start until the last entry is resolved.
- A pending, waitlisted, rejected or cancelled row cannot be checked in.
  A late pre-start confirmation after meeting seating blocks pairing.
  Check-in never counts as a seat purchase or changes a refund.
- Cover name-only guests, email claims, duplicate names, an override
  without a name, removal and re-entry, and rewind followed by a new seat.
- Race two staff actions and the start mutation. Verify totals and one
  audit row per actual change. Refuse mismatched registration and tournament IDs, revoked
  access and a write after start. Test a missing entrant beyond page one.

## F4 · Paste decklists and enforce format legality

- Test line endings, whitespace, set suffixes, duplicate rows, malformed
  quantities, oversized input, split names and preview cancellation.
  Compare normalized output with direct structured entry.
- Use dated fixtures around each size limit, a combined-board copy
  violation, an allowed exception, a banned card, an unknown card and
  unsupported or expired data. Unknowns never earn a pass.
- The default blocks a banned card in pasted and hand-entered lists
  on web, native and direct requests. The same list can be submitted
  with warnings after Staff disables enforcement for that event alone.
- Test legal, illegal and unverified lists with enforcement on and off for
  first submissions and resubmissions. Use the [current verdict table](../decklist-legality.md)
  for expected outcomes. Race a policy change with a save. Preserve the draft and current submission
  on refusal. In both modes reject malformed, stale or late submissions
  and respect guest and paper exceptions.
- A staff correction preserves the original and reason. A subsequent
  player revision supersedes the verdict. Verify revocation and isolation
  between two players, including the same player in two events.

## F5 · Complete the native player workflow

- Join a free tournament and an approval event. Test a pending entry,
  a meeting, a released round with a time extension, a held cut, a bye,
  a correction, a rewind and final results. Compare history and ranking
  with the same player on web.
- Drop between rounds, in an unfinished match, after a report and while
  pairings are held. Cancel once, double-tap once and race a new pairing.
  Confirm no unintended concession and no duplicate transition.
- Submit both boards, reconnect after a lost response, encounter a staff
  edit on another device and cross a deadline while editing. A different
  account on the same device must never see the first player's draft.
- Test shared state with unit tests and add repeatable [device flows](../../apps/native/README.md).
  Record iOS and Android results separately, including large text, screen
  reader labels, keyboard dismissal, focus and safe areas. Record any
  platform not exercised. A successful export alone proves only bundling.

## F6 · Clarify draws, reported results and staff invitations

- Confirm, decline and dismiss the intentional draw prompt on all three
  entry surfaces. Declining exposes the draw count, 0–0–1 requires its
  own confirmation and no cancellation writes a result.
- Reject 0–0–0, including omitted draws, in player and organizer writes.
  A prior 2–0 win followed by 0–0–3 gives 9 game points out of 15 (60%).
  With 0–0–1 instead, it gives 7 out of 9 (77.78%). Both add one match point.
- Check the 1–1–1 suggestion, an explicit 1–1–0, multiple played draws,
  entering 2–1 via 1–1, and a correction to a saved 1–1–0. Verify
  best-of-one, best-of-five and elimination restrictions.
- Exercise simultaneous reports, retry, native tab switching, history,
  audit and Overview counts. Check pending, revoked and accepted staff
  invitations without sending email.

## F7 · Owner, Admin and Staff

- Each role can manage two existing tournaments, a new private event and
  a convention child without assignments. Include attendance overrides,
  held printing, deck correction, scoring, rewind and eligible event deletion.
- Owner and Admin can edit the profile, invite either Admin or Staff
  and revoke pending invitations. Staff cannot do so through the UI or
  a direct request. No invitation grants Owner or changes an active role.
- With mocked payments, Owner and Admin can manage the account and retry
  settlement. Staff can configure tournament fees and trigger ordinary
  policy refunds without access to the organization's payout controls.
- Admin can save profile changes but cannot archive, including by direct
  mutation. Staff cannot archive either. Owner can archive only after
  closing events and settling payments. Test deletion under the same
  role restriction if an organization deletion operation exists.
- Deny pending invitees, inactive members and outsiders. Test an Admin
  in one organization who is Staff in another. Swap event IDs and revoke
  access during an open form. Verify server refusals and UI recovery.

## F8 · Late entry and missed rounds

- Exercise held, published and between-round entry, check-in on and off,
  a full event, the last round, a bracket first, later phases and closed
  events. Race the last seat, advancement and duplicate confirmation.
- In best-of-three, miss one round then win 2–0. Expect three points,
  50% own GWP and 100% MWP and GWP fed to the opponent. Repeat with
  best-of-one and five, a bye, a cut and a guest Claim.
- Compare standings from scratch with stored standings after admission,
  completion, rewind and re-pairing. Verify the original table count,
  slips, publication and ability to complete a held round.

## F9 · Forfeits, no-shows, double losses and disqualifications

- Cover each action in Swiss and elimination, best-of-one, three and
  five. Check keep-in, both absent, chained walkovers and the final.
- Race a player report against an award or DQ. Test correction, stale
  retries, revoked access, cross-event seats, rewind and a cancelled
  event with a round still marked active.
- Disqualify before and after the cut, with an unresolved match, a
  reported win and no match. Compare ranks, opponents' percentages,
  bracket, profile, print and audit after completion and rewind.
- Run browser cases for forfeit, no-show and correction in Pairings
  and DQ in Registrations. Verify each works without a separate report.

## F10 · Warnings, penalties and private conduct history

- Grant time and correct a score without creating a conduct record or
  loading private history.
- Issue and amend a warning. Verify unchanged score, timer, pairing,
  participation, standings, completion and rewind eligibility.
- Issue a match loss during play and a DQ between rounds. Race a report,
  retry, link an existing award and void a ruling. Verify atomic failure,
  one consequence per decision and visible correction history.
- Exercise guest Claim, duplicate names, a collision, convention
  children, cross-organization access and a revoked open panel. Inspect
  response fields and access records, including pagination.
- Test retention just before and at expiry, repeated cleanup and test
  event deletion. Check that private text cannot be recovered from the
  general journal or Player View.

## F11 · Table deadlines and missing results

- Find a table beyond page one. Grant, edit and remove time. Compare
  Pairings, Overview and Player View before the clock starts, while
  paused, after restart and in overtime. Test both themes, keyboard
  focus, narrow layouts and accessible labels.
- Flag, reopen and flag again. With seven of ten results in and one
  ghost, verify two active tables and three outstanding results.
  Block advancement even when only the ghost remains.
- Settle by player report, staff entry, no-show, forfeit, DQ and drop
  in separate cases. Verify one result and no stale flag. Complete
  another round without ever marking a table empty.
- Race flagging against a report, rewind and a second staff edit.
  Reject byes, missed rounds, held or finished matches, foreign IDs
  and revoked access. Verify player, public and print data omit flags
  and notes.

## F12 · Publishing pairings, standings and decklists

- Hold round two. Verify round-one standings stay visible and round-two
  opponents stay hidden. Publish, rewind, correct and pair again.
- Print a held round. Publish once, take one score by phone and another
  from a slip. Verify both count once and printing sends no alerts.
- Check audience restrictions on the event page, both player clients,
  profiles and direct queries. An invite alone grants no player access.
  Staff can still inspect held pairings in management views.
- Enable collection and keep the defaults. Verify lists appear only
  when staff complete the tournament. Repeat with collection off.

## F13 · Pairing alerts and reliable delivery

- Publish a held round while the player reads Standings on web and
  native. Verify one accessible toast, the correct destination and
  zero email jobs. Let it fade and find the table again on Match.
- Publish five minutes before starting the clock. Verify the timer
  counts from round start and the pairing alert fires only at publication.
  Pause, resume and restart the clock. Repeat without a timer.
- Check automatic release, a bye, a player already viewing Match,
  repeated publication, foreground push, reconnect and tab changes.
  No duplicate, obsolete or hidden pairing appears.
- Fail the table 7 push, rewind and re-pair at table 12. Run the old
  retry. Only the new assignment can be sent. Repeat with push off
  and verify the in-app experience still works without any email.
- Report a result while a reminder is queued. Verify both players'
  prompts clear. Switch accounts or revoke access with a toast visible.
- Force a rollback, interrupt a multi-page delivery, race workers and
  replay receipts. Check recipient sets, retry limits, uncertain sends,
  redaction and cleanup with a controlled clock.

## F14 · Publish collected decklists

- Submit two different lists before play. Verify only the second
  remains. Start with pairings held and try to save an open player
  draft. Verify the server refuses it and staff can still correct the list.
- Finish the last round, then complete the tournament. Verify the
  default publishes once at completion with no extra staff action.
- Test early publication, a staff correction, round-one rewind,
  restart, cancellation, private lists and disabled collection.
- Compare a corrected list, a Limited list, a paper exception and a
  missing list. Verify the reader sees only the intended boards.
- Open a restricted link as a player, spectator and invite holder.
  Check the returned fields and preserve any unsaved player draft.

## F15 · Transactional email and personal invitation links

- Capture each template. Test changed role, duplicate send, explicit
  resend, revoke, archive, wrong account and unverified or absent email.
- Open a private link signed out, switch accounts, register, then
  replay. Rotate the shared link independently. Check a full event,
  rejection, required badge, existing guest seat and paid approval.
- Register, join a waitlist, confirm a seat and play several rounds.
  Verify no automatic email is queued. Disable push and repeat.
- Revoke an invitation or cancel the event before retry. Verify the
  stale link is never sent. Use test destinations only.

## F16 · Native push, result reminders and preferences

- Exercise permission denial and recovery, reinstall, token rotation,
  stale receipts, two devices, shared phone and sign-out while queued.
  Verify one accepted push per notice and no cross-account content.
- Compare manual and automatic publication, byes, missed rounds
  and a cut. Verify printing slips leaves push delivery unchanged.
  Inspect payloads and tap every destination signed out, with the
  wrong account and after access changes.
- Check a 3:00 PM deadline with five extra minutes and a two-minute offset.
  Expect a 3:07 PM reminder. Test pause, overtime grant,
  restart, removal, opt-out, quiet hours and a daylight-saving boundary.
  Race both players' reports, awards, ghost/reopen and rewind against
  a due job and a retry.
- Verify actual permission prompts, foreground behavior, background
  delivery and cold-start routing on physical iOS and Android builds.
  Record simulated and provider-confirmed outcomes separately.
