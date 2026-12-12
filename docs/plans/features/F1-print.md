# F1 · Printable event materials

**Draft for review · Milestone 1 · Audit workflow 27**

Staff need to print and carry pairings to the posting area before releasing
them online. That lets players who use paper find their seats at the same
time as players using the app.

## Organizer workflow

1. From Pairings, select **Print**. Default to **By last name** for the
   selected round. Offer **By table** and **Result slips**. All three work
   for generated pairings while held and after publication. From Standings,
   offer the selected completed, released round.
2. Preview the full output with total counts, independent of filters and
   pagination. Show the tournament, phase, round and generation time on each
   page. For a held round, remind staff in the preview to post the sheets
   when they publish. The printout is ready to post without reprinting.
3. Recheck access and the selected content before opening the browser print
   dialog. If staff changed a pairing or rewound the round, invalidate the
   preview and flag previously printed copies for replacement. Never switch
   rounds silently. Changing only the release state leaves the sheets usable.
4. Staff take the sheets to the posting area, then use the existing
   **Publish pairings** action when ready. Neither printing nor cancelling
   the dialog publishes anything, starts the clock or sends a notification.

## Paper formats

- **By last name** — One row per entrant with name, opponent and table or
  bye. Sort by surname, then given name, then a stable event-local label.
  Use a recorded surname when available. For a display name alone, use the
  text before a comma in “Last, First”, otherwise the final word. Sort
  single names as written. Preserve the original spelling, accents and
  punctuation. The fallback can misread compound surnames, so show the
  ordering in preview. This sort has no effect on meeting seats or pairings.
- **By table** — One row per numbered table in numeric order, with both
  names. List byes and walkovers separately when they have no table.
- **Result slips** — One cut-apart slip for **every numbered table**,
  including tables with a result on a reprint. Include the round, table,
  players, match structure, blank spaces for each side's game wins and
  games drawn, and a way to flag a judge. No slip for a tableless bye or
  walkover. Explain when there are no numbered tables.
- **Standings** — Show the round, stored rank, player, match record, points,
  opponents' match-win percentage, game-win percentage and opponents'
  game-win percentage. Keep stored rank order even when displayed values
  round to a tie. Exclude live status and decisions from a later held cut.

Use safe names from the selected round. Redact email-shaped names, use
“Unnamed player” when needed and distinguish duplicates with the same
event-local label across sheets. Omit private notes, contact details,
database IDs, invite links and app controls. Repeat headers, keep rows
and slips intact, and use legible monochrome text on Letter and A4.

## Data and boundaries

Use [organizer round reads](../../../packages/backend/convex/tournaments/rounds.ts)
directly for all [three roles](F7-permissions.md) in the event’s organization. Keep held data out of [player and public reads](../../../packages/backend/convex/model/publicResults.ts),
shared URLs and caches accessible to other users. Printing needs no export
service. Leave scanning, signed results and automated posting out of scope.

## Acceptance tests

- [ ] For 17 Swiss entrants with one bye, print 17 surname-sorted rows,
      eight tables and eight slips while held. After reporting one or all
      tables, reprinting still yields eight slips.
- [ ] Confirm “Zoe Adams” precedes “Alex Young”. Cover “Adams, Pat”,
      single names, duplicate names, accented and long names and redaction.
- [ ] Print a held Top 8 and its slips. Verify public and player views
      remain unchanged and the Swiss printout reveals no cut. Publish without
      reprinting and compare the released pairings with the paper copies.
- [ ] Test re-pairing, rewind, revoked access, cross-organization requests
      and a filtered multipage field. Check print previews on both paper sizes
      and verify keyboard access.
