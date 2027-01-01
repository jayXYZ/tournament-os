# Rehearse a web deck check

Use organization members for the [private check](decklist-legality.md#check-a-table-on-the-web).
Agree who will grant time before approaching the table. If someone else
grants it first, load the current minutes and reason before deciding whether
to change the total.

The results below predate the removal of visiting judges. Where they mention
a visitor or a judge assignment, the runner now uses a Staff member and an
account outside the organization.

## Repeat locally

From the repository root, use Node 24, the locked pnpm dependencies, the
matching Playwright Chromium and an existing local Convex binary. Reserve
two unused consecutive loopback ports. Leave provider configuration unset.

```sh
git rev-parse HEAD
export FIELD_BACKEND="$HOME/.cache/convex/binaries/precompiled-2026-12-17-eff3605/convex-local-backend"
FIELD_PORT=49831 RAYON_NUM_THREADS=2 GOMAXPROCS=2 pnpm exec node scripts/pilot/deck-check.mjs
VITEST_MAX_WORKERS=2 pnpm --filter @paper-pairings/backend test deckChecks decklistLegality
VITEST_MAX_WORKERS=2 pnpm --filter @paper-pairings/web test deck-check-dialog time-extension-dialog decklist-review
```

The [focused runner](../scripts/pilot/deck-check.mjs) uses the
[local issuer](../scripts/pilot/local.mjs) and a disposable backend without
crons on 49831 and 49832. The [browser helper](../scripts/pilot/browser.mjs)
serves the route tree and CSS in memory at 127.0.0.1:49723 in separate
Chromium contexts. It substitutes local Clerk and Start adapters. Keep the
tabs connected throughout. Require exit zero, all four clock checks,
`outside access and audit passed` and the cleanup line. Cleanup also runs on
failure.

The runner creates a free Modern event through authenticated application
calls. The [fixture](../scripts/pilot/fixture.ts) fixes the seed and
tiebreak order for 16 synthetic accounts and supplies catalog `test-1`.
Setup uses normal submissions, a paper exception, a held table swap,
publication and a 50-minute timer. Deck inspection, correction and the
Owner's time changes use browser controls. The competing Staff grant is an
API call. Independent queries check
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

This run covered connected desktop Chromium only.

## Phone handoff and reconnect (2026-12-19)

At `d51334a247d9` the unchanged desktop check passed again. The phone
exercise used temporary Playwright variants of the same fixture and routes,
with separate synthetic sessions, Node 24.24.0 and disposable loopback
Convex `precompiled-2026-12-17-eff3605`. Chromium 151.0.7922.34 and WebKit
26.5 ran at 390 × 844 CSS pixels. Both handled Playwright taps, though
WebKit reported zero touch points at page load and Chromium reported one.
The runner above still covers desktop only. For the focused tests, add
`decklist-editor` to the web command above (44 web and 61 backend tests).

To repeat the phone exercise, adapt a local copy of the desktop runner.
Use `isMobile`, `hasTouch`, a device scale factor of 3 and a separate context
per page. Skip the Chromium permission grant on WebKit. Remove the desktop
helper's inline style injection and serve the built stylesheet at `/app.css`
in the in-memory route handler. WebKit rejected the HTML fallback there.
Scroll controls into view and tap them. Use Playwright for text entry and
option selection.

Enable the browser helper's reconnect hook for signed-in pages too
(`open(userId, path, true)`). Take only the affected context offline. Close its
`/sync` socket and immediately close retries until restoring connectivity.
Check `window.connected()` before, during and after. Fail if a socket opens
during the cut. Offline emulation alone did not stop WebKit from reconnecting.
Keep other sessions online and compare with fresh authenticated queries.

1. **Interrupt a private check.** Disconnect the Owner with nine minutes
   drafted at table 1. The check hid the cards and time form and asked
   for a reopen. In a separate Owner session in Registrations, edit Alpha's
   deck name and enter a **Reason for correction**. Go offline and tap
   **Save correction**. The editor disabled save while the request was pending.
   While both sessions were offline, Staff switched Alpha from Keruga to
   Gyruda, removed one Keruga, entered a correction reason and saved.
2. **Resolve the conflict.** On reconnect the editor warned that the record
   changed. **Discard draft and reload** restored the original title and
   new declaration. The interrupted check kept the cards hidden until
   dismissed and reopened. Revision 2 showed one of each sideboard card,
   the manual prompt and no old restriction. A fresh time form started at
   five. The server refused a nine-minute grant using the old list revisions.
3. **Grant once.** Search for Alpha as the visitor, disconnect and submit
   seven minutes with a reason. The button was disabled while pending.
   A fresh read showed no grant. On return it appeared once and survived
   another disconnect and reload. Replaying the original form version failed.
   After the grant, the Owner's competing save was disabled until
   **Load current** showed seven and the reason. The Owner changed it to
   eight, removed it and added five. At each step both players' countdowns
   were within three seconds of the expected time. The table 2 player
   stayed on round time. Results stayed pending.
4. **Revoke a pending grant.** Enter three minutes and a reason at table 2.
   Disconnect the visitor and tap **Grant time**.
   Revoke the visitor in Settings and confirm a fresh board read returns
   null. The disconnected phone still showed the player and its own typed
   reason. On return the save failed, the assignment became unavailable
   and the form disappeared. Reload and direct retry did not restore
   access. Table 2 had no extension. The journal showed one judge grant
   and three organizer changes, all at table 1.

The visitor had no organizer view, private lists, reason readback or edit.
Direct deck checks returned null for the visitor and all three players.
The two submitters saw their own titles under **More**. Neither the
visitor board nor player match responses exposed private list data or notes.

## Before a floor pilot

Use the web handoff for table lookup, inspection, correction and time grants. Treat a pending save or
cached board as unconfirmed. After an interruption, reopen the check, verify
the players and latest lists, and confirm the current minutes with the
organizer before retrying. Keep a disconnected screen private.

Both engines reached the second list and the correction, grant and revoke
controls. These were the smallest targets by height, in CSS pixels.

| Control                   | Chromium     | WebKit       |
| ------------------------- | ------------ | ------------ |
| Grant time (expand form)  | 84 × 20      | 84 × 20      |
| Declared Companion        | 318 × 38     | 318 × 23     |
| View decklist             | 150 × 24     | 145 × 24     |
| Load current              | 87 × 24      | 87 × 24      |
| Close and sideboard minus | 24 × 24 each | 24 × 24 each |

- **Check reach on equipment.** Try these controls one-handed with the
  keyboard up. Repeat the handoff with long lists, physical cards and
  paper submissions. Verify current card text independently. The fixture
  catalog cannot establish legality.
- **Walk the venue.** Test Wi-Fi handoffs, lock and resume, background
  suspension and a lost acknowledgement after a save. Check whether staff
  can confirm the result before leaving the table. Tabs stayed open during
  outages. We did not test durable offline storage, hosted sign-in,
  SSR, real devices or a deployment.
- **Decide with staff.** Ask separately who claims and hands off judge
  calls, and who orders and updates featured matches. A shared workspace
  may help if people lose track of ownership or order. Test whether missed
  alerts while locked or repeated recovery delays justify native support.
  This rehearsal identified no step that required a native client. It
  included no floor staff feedback. Changing clients grants no extra access.
