# Player decklists in Chromium

Run this [rehearsal](../scripts/pilot/player-decks.mjs) separately from the
weekly and roster checks. [CI](ci.md) also runs it on every pull request. Use Node 24, the installed pnpm workspace, Playwright
Chromium and a cached Convex local backend. Choose two free consecutive ports.
From the repository root, with no credentials or deployment settings required, run

```sh
git rev-parse HEAD
node -v
export FIELD_BACKEND="$HOME/.cache/convex/binaries/precompiled-2026-12-17-eff3605/convex-local-backend"
FIELD_PORT=49875 RAYON_NUM_THREADS=2 GOMAXPROCS=2 pnpm exec node scripts/pilot/player-decks.mjs
```

Expect the Chromium version, three progress messages ending with
`replacement rejected stale link and reset score`, cleanup and exit zero.
The pilot helpers serve the web bundle in memory with local Clerk and Start
adapters. Separate browser contexts authenticate with synthetic identities
and subscribe to the disposable loopback backend. Staff act through the
tournament APIs. The local card fixture supplies server checks only. The
draft preview has no downloadable catalog.

## Observed on December 19, 2026

Passed at `4ee8296baf5315fbf733b1ed0b06e2d831087fb3` with Node 24.24.0,
Chromium 151.0.7922.34 and the backend above.

- Alpha copied the staff correction from a private Modern list. Bravo could
  not retrieve it. The Pioneer event still had no submission after copying,
  after refusing Lightning Bolt and after Alpha removed it. Explicit submission
  saved revision one with 60 Islands and two sideboard Kerugas, one declared.
  Staff still need to check the starting deck restriction. The Modern record,
  including the original and reason, was unchanged.
- During a hold Bravo could reload Alpha’s directory link. Match offered no
  opponent. After release the score dialog focused the reader button.
  Bravo tabbed to enter one win and used Shift+Tab and Enter to open the
  reader. Both readers changed to 60 Forests and one undeclared Keruga
  without exposing the correction reason. Escape returned focus to the
  reader button. Disconnecting the Match tab closed its reader and left
  the separate directory online. The win survived reconnection.
- An unresolved sideboard card retired both links. Restoring eligibility
  required fresh links while the score stayed open. Rewinding round one
  closed both dialogs on Match and withheld the directory until the next
  hold. Releasing the replacement paired the same players with a new match
  ID. The old link and its token on the new match failed. The new score
  opened at zero.

This covers local web behavior only. Hosted authentication, live card data,
deployed builds and [physical device checks](pilot-device-checks.md#player-workflow)
remain separate.
