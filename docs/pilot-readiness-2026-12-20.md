# Paper Pairings pilot readiness

20 December 2026 · `dev/pilot-readiness` · [Integration commit 85972dbc](https://github.com/jayXYZ/tournament-os/commit/85972dbc43f2af653689178cc25c1173912c3d9b)

**Ready for a hosted dress rehearsal. Hold the live pilot.** The team can
run a complete tournament locally, recover the match record and check the
standings independently. The remaining decision depends on whether staff
can do the same on the intended deployment, phones, printer and venue network.

I recommend a **free, independent, one-on-one Standard event**. Rehearse
with 17 entrants, five Swiss rounds and a Top 8, the scenario already
covered locally. Have a scorekeeper review held rounds, post paper pairings
and collect slips if connectivity fails. Keep paid entry, convention badges,
external email and push delivery outside this pilot.

**Next decision.** Name a release lead and a scorekeeper, choose the
venue and freeze one candidate for the [five checks below](#what-must-pass-before-admitting-players).
Proceed only when each has a recorded outcome and staff can finish a
round on paper. The proposed event does not depend on additional formats
or a dedicated judge app.

## Branch status

The branch contains 79 PRs from #94 through #172, including the squash of
#133. At the integration commit, 612 files differed from `main` at
`22e3d864`. The one commit unique to `main` changed the council instructions.
The two branches have identical `AGENTS.md` contents. No merge to `main`,
deployment, database reset or provider activation was part of this work.
The [roadmap](../TODO.md#integrated-on-devpilot-readiness) keeps implementation
boxes open until the work reaches `main`.

### What organizers and players can do

| Area                        | Capability on dev                                                                                                                                                                                               | Evidence and limits                                                                                                                                                                               |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Set up and fill an event    | Reuse venues, clone a local start time, preview CSV imports, claim guest seats, collect private answers, send named invitations and promote a waitlist in order. A standalone roster can close without matches. | [Weekly copies](weekly-venues.md) passed both clock changes. The [roster exercise](pilot-roster-rehearsal.md) checked consent, access revocation, closure and answer deletion with captured mail. |
| Run the floor               | Hold and edit pairings, keep accessible seating, number shared halls, move tables, record extensions and adjudicate missed rounds, drops and disqualifications.                                                 | [Hall rehearsals](pilot-hall-rehearsal.md) exercised fixed seating through the final. Visiting judges can grant initial time. Private list inspection requires an organization member.            |
| Manage decks                | Copy a previous list as a private draft, check Standard legality, review declared Companions and show an eligible opponent list after release.                                                                  | [Player checks](pilot-player-decks.md) covered correction, disconnect and rewind. Staff still verify Companion restrictions and physical cards.                                                   |
| Publish and correct results | Hold standings independently, correct a result while rewind is allowed, replace stale printouts and export released standings for the prize desk.                                                               | [Qualifier exercise](pilot-qualifier-rehearsal.md) checked all 13 agreed columns with synthetic data. A rewind invalidated the old export even after identical results were approved again.       |
| Recover on mobile           | Mark stale reads, protect drafts across reconnects and clear sensitive views after access changes. Show adjusted clocks and event-specific alert preferences.                                                   | [Socket checks](native-socket-audit.md) and [clock checks](native-live-clock.md) used local virtual devices. Real authentication changes, backgrounding and network handoffs still need testing.  |
| Handle payment exceptions   | Owners and Admins can inspect exceptions and compare charge fees. Entry and badge return pages distinguish unconfirmed payments. Delayed failures can release blocked retries.                                  | [Payments guide](payments.md) covers the controls. Mocked outcomes and offline exports leave settlement, refunds, wallets and live redirects unverified.                                          |

### The nine latest merges

Each final head passed all four GitHub checks with zero unresolved review
threads at merge. The jobs covered tests, static checks, web build and
native bundle export. The native job does not run the app on a phone.

| PR                                                       | Checked head | Merge      | Change                                                                                                                                                          |
| -------------------------------------------------------- | ------------ | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [#164](https://github.com/jayXYZ/tournament-os/pull/164) | `633818b0`   | `da988690` | Documented [phone-sized judge handoffs](deck-check-rehearsal.md) under interruption and revocation.                                                             |
| [#165](https://github.com/jayXYZ/tournament-os/pull/165) | `f33226ba`   | `16fee7f2` | Added [weekly advisory checks](dependency-advisories.md), reviewed inputs and expiring exceptions.                                                              |
| [#166](https://github.com/jayXYZ/tournament-os/pull/166) | `b64b3c52`   | `d62a2771` | Updated Tiptap and ProseMirror and connected the event editor to its visible label.                                                                             |
| [#168](https://github.com/jayXYZ/tournament-os/pull/168) | `e4681df1`   | `8e468220` | Updated [Convex to 1.52](convex-pilot-checks.md) and protected the development deployment selection in both test runners.                                       |
| [#167](https://github.com/jayXYZ/tournament-os/pull/167) | `dab08018`   | `b4a3ef15` | Improved [contrast](design/web-accessibility.md) for errors, overtime clocks and placeholders.                                                                  |
| [#171](https://github.com/jayXYZ/tournament-os/pull/171) | `f53a260d`   | `6d7d6e17` | Updated compatible dependencies and fixed the intermittent editor focus test in jsdom.                                                                          |
| [#170](https://github.com/jayXYZ/tournament-os/pull/170) | `f7f5eba4`   | `f8ae7c29` | Corrected native deck warnings between minute ticks and exercised corrections and deadlines across disconnects.                                                 |
| [#169](https://github.com/jayXYZ/tournament-os/pull/169) | `082f2f5b`   | `1cb2b7a7` | Exercised Life Tracker extensions, pause, restart, overtime and event overrides on virtual iOS and Android devices.                                             |
| [#172](https://github.com/jayXYZ/tournament-os/pull/172) | `06128df4`   | `85972dbc` | Added [Maestro scenarios](../apps/native/README.md#synthetic-payment-returns) for paid scanner joins and cold payment links. These still need device execution. |

## What passed on 20 December

The isolated integration checkout at `65628783` and the final remote merge
at `85972dbc` have the same Git tree, `cfb48f579ced6690af66909a9307e7649c4c812d`.
The local run used Node 24.24.0, pnpm 11.9.0 and a frozen offline install.

- **Full check.** `VITEST_MAX_WORKERS=2 pnpm check` passed 2,881 workspace
  tests across 185 files and 15 Node tests. The workspace total comprises
  175 shared, 1,294 backend, 529 core, 242 native and 641 web tests.
- **Performance.** `pnpm check:performance` passed seven web routes and both
  offline native exports. Client JS and CSS used 2,585,899 of 2,700,000
  bytes. Hermes used 9,771,390 of 10,000,000 bytes on iOS and 9,958,732
  of 10,200,000 on Android. Measure startup and responsiveness on the
  actual phones.
- **CI investigation.** The editor test sometimes finished before Tiptap's
  delayed focus callback. Waiting one animation frame reproduced the
  missing range geometry error. The test now provides those methods for
  its own lifetime and checks focus before saving. Six focused runs
  passed, followed by the full suite and CI. Application code was unchanged
  by this fix.

The following checks ran at `2b395fb0`. The sole difference from the final
tree is the 16-line addition to the editor test described above.

- **Event rehearsals.** All seven isolated scenarios passed using Chromium
  and local Convex (`precompiled-2026-12-17-eff3605`). They covered weekly
  copies, qualifier import and export, standalone rosters, player decklists,
  judge deck checks, hall seating and the [combined Standard and Milestone 2
  exercise](rehearsals.md#combined-local-rehearsal). Replay recovered all
  47 matches from the event ledger. Restoring a hosted backup remains open.
- **Browser checks.** Chromium and WebKit passed focus, motion and 1,848
  layout combinations across 42 states, 11 sizes and two themes. The
  Chromium accessibility run passed. The [earlier detailed audit](design/web-accessibility.md)
  at `14cc6316` reported 344 incomplete automated observations across repeated
  scans. All 88 contrast samples with thresholds passed. Eight disabled
  control samples were informational. Manual review is still required.

## What must pass before admitting players

These are proposed owners and acceptance criteria for one release candidate.
Record the backend revision, web URL, native build IDs, devices, network,
date, operator and result in the [delivery record](delivery-status.md#recording-the-next-verification).
Repeat affected checks after any release change.

1. **Release lead — establish one working deployment.** Use a fresh
   pre-production database or reset and reseed incompatible test data.
   Let outstanding rewind cleanup finish first. Coordinate backend and
   web changes and deploy `users.viewerSubject` before the native clients.
   Verify the stable HTTPS origin, SSR, Clerk sign-in and recovery,
   verified-email claims, private links and revoked access. Confirm a
   current card catalog, correction and fallback behavior. The web warnings
   passed a [local check](delivery-status.md#web-deck-warnings-between-minute-ticks-2026-12-29)
   on 29 December for catalog changes between minute ticks. Repeat it here.
2. **Maintainer — resolve the two remaining high findings.** The
   [19 December audit](dependency-advisories-2026-12-19.md#remaining-high-findings)
   on the same lockfile reduced high findings from 70 to 2, with zero
   critical, 21 moderate and one low. The separate audit still exited 1.
   Trace `decode-uri-component@0.2.2` through Expo Router and
   `zod@3.25.76` through Expo CLI and shadcn. The dependency paths alone
   do not establish runtime exposure. Upgrade compatible parents
   or document a justified, owned, expiring exception for each remaining
   exposure. Rerun the audit and verify the weekly job once it reaches
   the default branch. Registry results are separate from PR checks.
3. **Operations lead — prove detection and recovery.** Trigger a controlled
   error in each client and SSR, verify readable source locations in Sentry and
   confirm backend exception reporting or an explicit monitored fallback.
   Restore a hosted backup in isolation with delivery off. Time the restore
   and reconcile users, rounds, results, lists, journal and queued work.
4. **Head judge and scorekeeper — run the event on that build.** Use
   Owner, Admin, two Staff accounts and separate players. Run the
   [17-player exercise and adjudication cases](rehearsals.md#milestone-2-rehearsal).
   Include a late entry, bye, draw, withdrawal, DQ, stale confirmation,
   staff revocation and the last permitted correction before later play
   locks rewind. Account for every entrant and compare standings with
   an independent calculation. Keep automatic pairing publication off.
   [Review each held draw](rehearsals.md#swiss-pairing-review) for eligibility,
   bye history and avoidable repeats, including after edits or rewind.
5. **Floor lead — prove the venue setup and fallback.** Follow the
   [physical checklist](pilot-device-checks.md) on an iPhone and Android
   phone. Test poster scans and manual entry, large text, screen readers,
   voice control, focus, judge controls, lock and resume, Wi-Fi loss and
   a lost response. Confirm no duplicate score or exposed private draft.
   Check accessible seating and printed Letter/A4 sheets. For a full
   17-player draw expect 17 names, eight tables, one bye and eight slips.
   Name one person to replace stale sheets and reconcile paper results.

**Day-of stop rule.** Keep a round held if staff cannot verify the draw,
current results or player access. Stop digital entry if connectivity or
privacy is uncertain. Use the last verified sheets and signed slips, then
have the scorekeeper reconcile them before publishing again. Keep private
conduct details out of the pilot until access and retention are agreed.

## Work that can wait for a broader launch

- **Messages.** Use posted pairings and staff announcements. The earlier
  [alert exercise](delivery-status.md#milestone-3-and-a5-through-152-2026-12-19)
  captured 8,115 synthetic alerts once each, with a slowest handoff of
  35.204 seconds. Verify controlled inboxes, provider receipts, real phone
  delivery, opt-outs, retries and stale links before relying on alerts.
- **Payments and badges.** Keep native Checkout off. Exercise the scanner
  and return flows on both platforms, sandbox webhooks, delayed settlement,
  wallets, cancellations, partial refunds and payout reconciliation before
  accepting money.
- **Scale and new formats.** Earlier [2,048-player checks](concurrent-drops.md)
  used local infrastructure. A [December 29 follow-up](registration-bursts.md)
  reproduces the registration retries and explains their likely cause.
  Hosted capacity and native recovery from an exhausted retry remain open
  before a large field. Defer Draft, mixed formats, multiplayer, teams, advanced convention operations
  and sanctioned reporting. Evaluate judge-call assignment and ownership
  transfer separately with organizers.
