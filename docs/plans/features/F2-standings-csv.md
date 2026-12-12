# F2 · Export standings as CSV

**Optional proposal · Outside the pilot · Audit workflow 28**

No current feature depends on a standings CSV. [Printing](F1-print.md)
reads ranked rows directly, F18 imports entrants, and recovery needs the
underlying round records. The shared requirement is accurate standings.
CSV is one possible delivery format.

**Recommendation** — Defer implementation until an organizer identifies a
concrete use, such as a prize spreadsheet or an external reporting system.
Confirm the recipient and required columns first. Keep the design below
for that review.

## Proposed scope if needed

A scorekeeper needs the standings at the Swiss cut for prizes and a separate
file for the final event result. Each file must preserve the order the engine
actually used, even when two percentages look identical on screen.

Offer organizer downloads for any completed,
released round. A phase shortcut selects the last completed round of a
finished phase. Enable **Final standings** only for a completed tournament.
Exclude personal contact, payment and publisher-specific identifiers.

## Organizer workflow

From Standings, select **Export CSV**, choose the snapshot and review the
phase, round, scope and row count. Default to the selected completed round.
Label an interim export “Through round N”. A cancelled event can still have
a completed round, but cannot have a final export. Disable missing selections
with a reason. Preserve the current screen's search, filters and page.

Generate a UTF-8 CSV download named from a safe event label, phase, round
and scope. Do not put private codes in filenames. Revalidate access and the
selected snapshot on download. Refuse a stale selection after a rewind.
Report failures and allow a retry without downloading an empty or partial file.

## Snapshot and columns

Use the full ranked rows from [round standings](../../../packages/backend/convex/tournaments/rounds.ts)
and the [final placement rule](../../../packages/backend/convex/model/playerResults.ts).
The final round already ranks the field, including cut and dropped entrants.
Do not splice earlier phases into a second ranking. Preserve the stored
order and ranks. The [ranking calculation](../../../packages/backend/convex/model/standings.ts)
uses exact values unavailable in rounded output.

Proposed header, in order, with one record per ranked entrant:

```csv
event,phase,round,scope,rank,player,match_wins,match_losses,match_draws,match_points,omw_pct,gw_pct,ogw_pct
```

- Scope is `round`, `phase` or `final`. Include the tournament-wide round
  number. Percentages use numeric units from 0 to 100, a decimal point and
  four decimal places. For example, 0.625 becomes `62.5000`.
- Use the round's stored display name with public-style email redaction.
  Use “Unnamed player” when absent. For ambiguous labels, add an event-local
  disambiguator consistent across [F1](F1-print.md) sheets and this export.
  Never print a raw database ID. Omit live registration state, opponent IDs,
  seed, sort keys and cut decisions made in a later round.
- Quote and escape commas, quotes and line breaks. Neutralize formula-like
  text in all user-controlled fields, including leading whitespace or control
  characters before `=`, `+`, `-` or `@`. Keep numbers numeric.
- Restrict the download to [authorized staff](F7-permissions.md). No public
  file hosting, custom column builder, database backup or publisher submission.

## Acceptance tests

- [ ] Export a 17-player event before and after Top 8. The Swiss file
      remains stable during a hold. The completed event file gives the
      champion rank one and keeps each ranked entrant exactly once.
- [ ] Compare the output with independent expected ranks for the audit's
      tiebreak regression, a dropped player and a bracket walkover. Compare
      the same snapshot with the printed standings.
- [ ] Parse the downloaded bytes with a CSV reader. Cover a field beyond
      one UI page, Unicode, duplicate names, embedded quotes, commas, newlines,
      formula-like labels and redacted names. Verify the header and row count.
- [ ] Reject cross-event IDs, revoked access, an open round and a rewound
      snapshot. A filter that hides all rows on screen never truncates a file.
