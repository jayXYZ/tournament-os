# Qualifier import and prize sheets on loopback

Use this exercise to check [entrant import](entrant-import.md), [private
registration fields](registration-fields.md) and [standings release and
export](rehearsals.md#standings-review) together. An organizer prepares the
Swiss cut and final prize sheets and enters scores.

## Run locally

From the repository root, use Node 24, installed pnpm workspace dependencies,
Playwright Chromium, Python 3, Poppler `pdftotext` and a cached Convex local
backend. Choose two unused consecutive loopback ports (49861 and 49862 below).
Use only the built-in synthetic data. No source file or service credentials
are needed.

```sh
git rev-parse HEAD
node -v
export FIELD_BACKEND="$HOME/.cache/convex/binaries/precompiled-2026-12-17-eff3605/convex-local-backend"
FIELD_PORT=49861 RAYON_NUM_THREADS=2 GOMAXPROCS=2 pnpm exec node scripts/pilot/qualifier.mjs
```

Expect the Chromium version, `import and repeat`, six CSV verification lines,
the Letter and A4 confirmation, one cleanup message and exit zero.
The [runner](../scripts/pilot/qualifier.mjs)
uses a temporary database and a web bundle served in memory at
`127.0.0.1:49723`. Separate Chromium contexts subscribe to local Convex
as owner, applicant and signed-out spectator. A second
owner context keeps a preview open. Playwright supplies the file input from
memory and discards downloads when the contexts close.

The browser handles import, application, approval,
standings release, export and print. The runner uses normal Convex APIs for
setup, claim on sign-in, scoring, progression, pairing publication, rewind and
additional access checks. The [output checks](../scripts/pilot/prize-sheet.mjs)
derive expected rows from the four entrants and the scores entered at the
tables. Python reads the downloads and Poppler extracts the PDF text.

## Local result on 2026-12-19

Revision `010e5ea1b9e3bffe34665b5d8e2ec3bdb5e738ba` passed on top of
`dev/pilot-readiness` at `43f92ad6`, when a visiting scorekeeper role still
existed and entered the scores. The run used macOS 27.2.1 arm64,
Node 24.24.0, pnpm 11.9.0, Chromium 151.0.7922.34,
Python 3.15.2, Poppler 26.11.0 and the backend above.

- The event template included both required fields. One invalid email,
  two missing answers and a repeated publisher ID blocked the batch.
  Correcting the file admitted three players and skipped a namesake.
  Selecting it again showed four duplicates and disabled confirmation.
  A fourth player applied and received approval in a separate session.
- The claimed entry and the applicant retained leading zeros and confirmed
  eligibility. Sharing was off for both filings. Neither the owner nor the
  visitor could read the answers through the shared details query.
  The visitor could enter initial scores. Organizer queries for import preview, standings
  review, print and export refused the visitor. The assignment ended at closure.
- Staff printed held Swiss standings before the first release. Advancing
  to a held Top 2 left the public table intact. Rewind withdrew that table
  and invalidated print. After identical recompletion and approval, the stale
  export still failed. A fresh Swiss file matched the original byte for byte.
- The Swiss winners scored 2–1 and 2–0 with three drawn games at the
  second table. The second seed won the final 2–0. The other two players
  kept Swiss order even though fourth place now had a higher opponents’
  match-win percentage than third (100% versus 50%).
- During review, the spectator and Swiss export retained the first
  release. Approving round two allowed a round export. After closure,
  the spectator saw the interim table until final release enabled the
  final label and download.
- All six downloads matched the [agreed 13 columns](plans/features/F2-standings-csv.md#snapshot-and-columns)
  in order. All four ranks, including both players outside the cut, matched
  the expected names, numbers, records, points and percentages in CSV and
  eight PDFs. The checks covered Unicode, commas, embedded quotes, a
  formula-like name and exclusion of private answers and email.

This run used local Clerk and Start adapters and skipped SSR and crons.
It did not exercise a deployed build, hosted sign-in, native clients, the
system print dialog, physical output or delivery to a scorekeeper. PDF text
checks do not establish visual fit. Keep the [device and print checks](pilot-device-checks.md)
for the pilot build.
