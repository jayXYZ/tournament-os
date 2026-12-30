# F2 · Export standings as CSV

**Confirmed use · Scorekeeper’s prize sheet**

The scorekeeper needs a Swiss cut file and a separate file for the final
result. The organizer generates both from the web workspace. The agreed
columns appear below. Rehearsals use synthetic entrants only.

## Organizer workflow

Follow the [prize sheet rehearsal](../../rehearsals.md#standings-csv).
Organization owners, admins and staff can download the file. A visiting
event assignment alone grants no export access, including a scorekeeper
assignment. Printing and recovery remain independent of CSV.

**Export CSV** opens on the selected completed round. Check the event,
phase, round, scope and player count. The download includes all ranked
players regardless of screen order, search or page.

- **Through round N** uses that round's released standings.
- A phase shortcut uses the last round of a completed phase. It stays
  unavailable if that round's results are held.
- **Final standings** requires a completed event and released final results.
  In review mode an interim approval of the last round is insufficient.
  Cancellation preserves earlier releases and never produces a final.

The [organizer query](../../../packages/backend/convex/model/standingsCsv.ts)
checks membership through its [adapter](../../../packages/backend/convex/tournaments/rounds.ts)
and rechecks the release and selected snapshot on download. A rewind
invalidates all open export previews for the event, even after identical
results are entered again.
In review mode, held changes to scores and ranks stay out of the file.
Only the latest completed round can be approved again. An older
approved sheet keeps its released ranks even after a newer round records
a disqualification. Automatic exports and staff printouts remove
disqualified players from earlier standings and close the gaps.

## Snapshot and columns

Use the full ranked rows from [round standings](../../../packages/backend/convex/tournaments/rounds.ts)
and the [final placement rule](../../../packages/backend/convex/model/playerResults.ts).
The final round already ranks the field, including cut and dropped entrants.
Do not splice earlier phases into a second ranking. Preserve the stored
order and ranks. The [ranking calculation](../../../packages/backend/convex/model/standings.ts)
uses exact values unavailable in rounded output.

The UTF-8 file starts with this header and has one record per ranked entrant.

```csv
event,phase,round,scope,rank,player,match_wins,match_losses,match_draws,match_points,omw_pct,gw_pct,ogw_pct
```

- Scope is `round`, `phase` or `final`. Include the tournament-wide round
  number. Percentages use numeric units from 0 to 100, a decimal point and
  four decimal places. For example, 0.625 becomes `62.5000`.
- List the account's real name first, followed by any distinct listed name.
  For guests, use the round's stored name. Withhold email-shaped names.
  Use “Unnamed player” when absent. Append the same event-local
  number as on printed sheets to every name, including namesakes.
  Never print a raw database ID. Omit live registration state, opponent IDs,
  seed, sort keys and cut decisions made in a later round.
- Quote and escape commas, quotes and line breaks. Neutralize formula-like
  text in all user-controlled fields, including leading whitespace or control
  characters before `=`, `+`, `-` or `@`. Keep numbers numeric.
- Build the filename from bounded event and phase labels, global round
  number and scope. The browser creates the file locally. No file is
  hosted or sent to a publisher.

## Local acceptance coverage

See the [Convex specs](../../../packages/backend/convex/standingsCsv.convex.spec.ts),
[tiebreak regression](../../../packages/backend/convex/standingsPrecision.convex.spec.ts)
and [browser rehearsal](../../../apps/web/e2e-layout/standings-csv.mjs).

- [x] Import 17 synthetic guests through F18 and export before and after Top 8. The Swiss file
      remains stable during a hold. The completed event file gives the
      champion rank one and keeps each ranked entrant exactly once.
- [x] Compare the output with independent expected ranks for the audit's
      tiebreak regression, a dropped player and a bracket walkover. Compare
      the same snapshot with the printed standings.
- [x] Parse the downloaded bytes with a CSV reader. Cover a field beyond
      one UI page, Unicode, duplicate names, embedded quotes, commas, newlines,
      formula-like labels and redacted names. Verify the header and row count.
- [x] Reject cross-event IDs, revoked access, an open round and a rewound
      snapshot. A filter that hides all rows on screen never truncates a file.
