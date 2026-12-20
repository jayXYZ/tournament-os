# Rehearse a web deck check with a visiting judge

Use an organization member for the [private check](decklist-legality.md#check-a-table-on-the-web).
A [visiting judge](event-staff.md) can grant initial time without seeing
either deck. Agree who will grant time before approaching the table. If
someone else grants it first, load the current minutes and reason before
deciding whether to change the total.

## Repeat locally

From the repository root, use Node 24, the locked pnpm dependencies, the
matching Playwright Chromium and an existing local Convex binary. Reserve
two unused consecutive loopback ports. Leave provider configuration unset.

```sh
git rev-parse HEAD
export FIELD_BACKEND="$HOME/.cache/convex/binaries/precompiled-2026-12-17-eff3605/convex-local-backend"
FIELD_PORT=49831 RAYON_NUM_THREADS=2 GOMAXPROCS=2 pnpm exec node scripts/pilot/deck-check.mjs
VITEST_MAX_WORKERS=2 pnpm --filter @paper-pairings/backend test deckChecks decklistLegality eventStaff
VITEST_MAX_WORKERS=2 pnpm --filter @paper-pairings/web test deck-check-dialog time-extension-dialog event-staff-board decklist-review
```

The [focused runner](../scripts/pilot/deck-check.mjs) uses the
[local issuer](../scripts/pilot/local.mjs) and a disposable backend without
crons on 49831 and 49832. The [browser helper](../scripts/pilot/browser.mjs)
serves the route tree and CSS in memory at 127.0.0.1:49723 in separate
Chromium contexts. It substitutes local Clerk and Start adapters. Keep the
tabs connected throughout. Require exit zero, all four clock checks,
`revocation and audit passed` and the cleanup line. Cleanup also runs on
failure.

The runner creates a free Modern event through authenticated application
calls. The [fixture](../scripts/pilot/fixture.ts) fixes the seed and
tiebreak order for 16 synthetic accounts and supplies catalog `test-1`.
Setup uses normal submissions, a paper exception, a held table swap,
publication and a 50-minute timer. Assignment, deck inspection, correction,
time changes and revocation use browser controls. Independent queries check
the returned data and journal.

## Observed on 2026-12-19

Revision `2e5247137735` passed with Node 24.24.0, Chromium 151.0.7922.34
and Convex `precompiled-2026-12-17-eff3605`. The focused suites passed
61 backend and 27 web tests.

1. **Assign and release.** The visitor created a code in Account settings.
   The Owner assigned Judge in Settings. The visitor saw a waiting page,
   and another judge's valid link for a sibling event in the same
   organization showed an unavailable assignment. Three player tabs waited
   for pairings. The Owner swapped tables 1 and 2 while held. The visitor
   still received no round until publication.
2. **Check both tables.** In Pairings, **Manage table 2 → Check decklists**
   distinguished a paper list from a missing submission. Escape returned
   focus to table 2 and the next click opened table 1. In two runs on
   `d351bf02`, closing during the menu exit restored focus but left the page
   ignoring clicks. The menu now skips its exit animation when opening a
   dialog. The regression test reproduces the blocked clicks without the fix.
3. **Review the moved match.** Table 1 showed Alpha's 60 Islands and
   Bravo's 60 Forests. Each sideboard contained two Kerugas and one Gyruda.
   Staff saw the mana value restriction for Alpha's declared Keruga and a
   manual verification prompt for Bravo's declared Gyruda, whose fixture
   entry lacks restriction text. Each sideboard counted three.
4. **Correct with a draft open.** While the Owner had nine minutes
   drafted, a separate Staff account used **Registrations → View decklist**
   to switch Alpha's declaration to Gyruda. The open check showed revision 2,
   the unchanged sideboard and manual prompt. It dropped the old restriction
   and time form. The new form started at five minutes.
5. **Grant once.** The judge found Alpha and Bravo and granted seven minutes
   with a private reason. The visitor had no deck check, organizer access,
   reason readback or edit. The Owner's open save was disabled until
   **Load current** revealed seven and the reason. From the check the Owner
   changed the total to eight, removed it and granted five. Removal did
   not restore the visitor's grant control. The journal attributed the
   first change to the judge's account and the next three to the organizer role.
6. **Compare the clocks.** Both table 1 players followed +7, +8, zero and
   +5 minutes. A table 2 player stayed on the round deadline. At each step
   the displayed countdown was within three seconds of the expected time.
   Live match subscriptions matched fresh reads and results stayed pending.
   Match responses and the visitor board omitted private cards, titles and
   notes. Each submitter still saw their own title on the player page.
   No opponent link appeared. Direct table checks returned null for the
   visitor and all three players using the Owner's pairing identifiers.
7. **Revoke during play.** The Owner revoked access with a grant open on
   table 2. The connected visitor lost the table and form. The server
   rejected a save using that form's version, and reloading the assignment
   still showed it as unavailable. The Owner's check stayed open.

## Before a floor pilot

The connected web workflow covered finding a table, inspecting lists,
handing off time and correcting it. A native screen alone would give a
visiting judge no further right to read lists. Keep private review with an
organization member and test the handoff on venue Wi-Fi with physical
cards and paper lists. Verify current card text independently. The sample
catalog cannot establish deck legality.

Try phone-sized controls, walking between tables, lock and resume, and
loss of connectivity during a correction or revocation. Check for stale
cards and duplicate grants on return. Record which tasks still need native
support. Evaluate judge-call assignment and a featured-match queue
separately with floor staff. This run covered desktop Chromium only and
skipped hosted sign-in, SSR, real devices, offline recovery and deployment.
