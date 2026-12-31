# Fixed tables and shared halls on loopback

Use this rehearsal for F20a and F20b before the
[venue checks](pilot-device-checks.md#fixed-accessible-tables). It exercises
one synthetic event. Scorekeepers still have to agree on ranges across events.

## Run locally

Use Node 24, installed pnpm workspace dependencies, Playwright Chromium,
Poppler `pdftotext` and a cached Convex local backend. From the repository
root, choose two consecutive unused loopback ports. Run this separately from
the [combined rehearsal](rehearsals.md#combined-local-rehearsal) and field-size
probes. Leave credentials and delivery configuration unset.

```sh
git rev-parse HEAD
node -v
export FIELD_BACKEND="$HOME/.cache/convex/binaries/precompiled-2026-12-17-eff3605/convex-local-backend"
FIELD_PORT=49821 RAYON_NUM_THREADS=2 GOMAXPROCS=2 pnpm exec node scripts/pilot/hall.mjs
```

Expect exit zero, nine groups of six PDFs, `final at 140, request cleared`
and one cleanup message. Each group logs the table or award followed by
entry numbers. The [runner](../scripts/pilot/hall.mjs) captures the browser's
PDFs in memory and checks the extracted text. It retains no files.
Allow a few minutes. If interrupted for 30 minutes, start over with
fresh synthetic tokens.

The combined fixture supplies 16 entrants, five Swiss rounds, a Top 8 and
manual publication. A temporary Convex project runs without crons on
127.0.0.1 (49821 and 49822). Playwright serves the web bundle and CSS
in memory at 127.0.0.1:49723 with local Clerk and Start adapters.
Separate Chromium contexts use synthetic staff and player identities
and a signed-out spectator. The app subscribes to the local backend.
Staff use the UI for settings, requests, conflict recovery, pairing repairs,
moves, swaps, print and round two publication. The script also calls the
ordinary tournament APIs for scores, drops, progression, rewind and
refusal checks.

## Results on 2026-12-19

Tested `62cf294a7a4694397e9b6fcb6fa6d6a3266058a2` on top of
`dev/pilot-readiness` at `d351bf02`. The run used macOS 27.2.1 arm64,
Node 24.24.0, pnpm 11.9.0, Chromium 151.0.7922.34, Poppler 26.11.0
and the backend above.

- **Requests.** Two different held matches could not share 140.
  Opponents requesting 140 and 142 could agree on 140. A scored match
  and a drop concession resisted both a move and a conflicting request.
  Changing a request after publication left the released draw intact.
- **Recovery.** The next draw refused two matches requesting 140.
  Both tags stayed visible across navigation to Registrations. Staff
  found Guest09 by tag, changed the request to 141, saw the reminder
  and retried with 101 in the draw review. Bravo also requested 141
  but received a bye. Clearing those requests left the draw unchanged.
- **Repairs and replacements.** Breaking and remaking two Swiss matches
  returned Alpha to 140 and assigned the ordinary match from 105 to 108.
  Moving 101 to 125 invalidated another staff screen's print preview.
  A third screen warned that the match had moved and disabled saving
  a 2–1 draft. Swapping 102 and 103 closed the open release review.
  Opponents stayed together. A move failed after release and again
  when rewind reopened that round.
- **Visibility.** During holds the player cards and current-match responses
  withheld tables and opponents. The public view stayed on the previous
  release. On release, public rows and the two players' assignments agreed
  with the draw. Alpha's live region reported round two at 140 once,
  including a disconnect and reconnect after dismissal.
- **Redraw and cut.** Changing the start to 201 left the untouched third
  draw alone. After rewind the replacement started at 201.
  Staff moved Bravo to 225. Swapping quarterfinals 201 and 203 preserved
  seats. Their winners advanced in seat order. A departed winner gave
  Bravo a semifinal walkover. Alpha stayed at 140 through the final against Bravo.
  Clearing the request after completion preserved the final table.
- **Paper.** All 54 Letter and A4 PDFs matched the expected rows in both
  list orders and on result slips. These covered the original held round
  two, its replacement and release, then held and released round three,
  quarterfinals and semifinals. Byes and the walkover had no table or slip.
  No accommodation label appeared on the checked pages or PDFs.

## Still at the venue

Follow [physical printing](pilot-device-checks.md#physical-printing) and
[shared halls](pilot-device-checks.md#shared-halls-and-table-changes).
Print on actual stock, check margins and legibility, cut slips, discard
old copies and compare signs and routes as tables come down. Compare
the released sheets with iPhone and Android. Listen to screen readers
and check opted-in alerts and reconnect on the venue network. The local
run covers neither hosted sign-in and server rendering nor provider
delivery, deployed builds or physical devices.
