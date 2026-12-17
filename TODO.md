# Paper Pairings roadmap

Reviewed through PR #87 on `main` at `2a7fc710` on 2026-12-17. The
[repository audit](docs/repository-audit-2026-12-12.md) describes an earlier
revision. All eleven numbered fixes have landed. The milestones below order
the remaining work. Sections 0–10 retain their original numbers for links
from code, decisions and runbooks.

A checked implementation item means merged on `main`. Historical exercises
apply only to their recorded builds. Record new environment, revision, date
and outcome in [delivery status](docs/delivery-status.md). The app remains
pre-production.

## Next priorities

The pilot is a free, independent, one-on-one Constructed event. The
[first-batch plans](docs/plans/features/README.md#milestone-1--event-day-essentials) describe the original
proposals. F2 (standings CSV) remains optional.

### Milestone 1 — Event-day essentials

**All six features have merged.** Local `pnpm check` passed at `9137b4da`
on 2026-12-12 (1,677 tests). The [17-player rehearsal and isolated recovery
drill](docs/delivery-status.md#milestone-1-rehearsal-2026-12-12) ran at
`9137b4da` with PDF output. A follow-up replay verified the missed-cut
ranking fix. Physical printing and the broader device checks remain open.

- [x] [F1 · Print pairings, result slips and standings](docs/plans/features/F1-print.md) (#66, §8)
- [x] [F3 · Check in arrivals and reconcile the field before pairing](docs/plans/features/F3-check-in.md) (#65, §3)
- [x] [F4 · Import decklists and enforce Standard legality by default](docs/plans/features/F4-decklists.md) (#70, §6)
- [x] [F5 · Complete the native player workflow](docs/plans/features/F5-native.md) (#68, §8)
- [x] [F6 · Clarify draw entry, reported results and invitations](docs/plans/features/F6-results.md) (#67, §1)
- [x] [F7 · Define Owner, Admin and Staff access across the organization](docs/plans/features/F7-permissions.md) (#69, §5)

**Before the pilot**

- [x] Reset the pre-production database for F4’s required policy and verdict
      fields. Deploy the backend and both clients together for decklists,
      drop confirmation and Overview counts. Verify the attendance index.
- [x] Observe the Thursday 12:00 UTC [Scryfall refresh](docs/decklist-legality.md#refresh-and-fallback)
      on the pilot deployment. The [scheduled run](docs/delivery-status.md#scheduled-scryfall-refresh-2026-12-17)
      passed on 2026-12-17, including preview integrity and six-format coverage.
      The [isolated fallback checks](docs/delivery-status.md#catalog-fallback) also passed (#71).
- [ ] Finish the [device and printer checks](docs/pilot-device-checks.md)
      in §8. The [iOS simulator](docs/delivery-status.md#ios-and-web) and
      [Android emulator](docs/delivery-status.md#android-and-web-2026-12-13)
      both saved two legal Standard revisions with enforcement on (#72).
- [x] Rehearse a 17-player event on one identified build. Use Standard to
      exercise automatic legality checks. Include guests, check-in and an override,
      a deck correction, a bye, a draw, a withdrawal, a result correction
      and reconnect. Have Owner, Admin and Staff exercise check-in and printing.
      Print the held Top 8 before publication, then compare the posted
      pairings with the app. Independently check final ranks against printed
      standings.
- [x] Reconstruct the event from saved round records in a separate recovery
      drill. Keep a paper fallback until the drill succeeds. Record both
      exercises in [delivery status](docs/delivery-status.md).

### Milestone 2 — Competitive operations

**All four features have merged.** Local `pnpm check` passed at `9c1e7ec5`
on 2026-12-14 (1,859 tests). The [browser checks](docs/delivery-status.md#f10-conduct-local-integration-checks-2026-12-13)
used simulated responses. The merged build still needs rehearsal.

- [x] [F8 · Admit late entrants and score missed rounds](docs/plans/features/F8-late-entry.md) (#74, §§1, 3)
- [x] [F9 · Adjudicate forfeits, no-shows, double losses and DQs](docs/plans/features/F9-adjudication.md) (#75, §5)
- [x] [F10 · Record warnings, penalties and private conduct history](docs/plans/features/F10-conduct.md) (#76, §5)
- [x] [F11 · Show adjusted deadlines and flag empty tables with missing results](docs/plans/features/F11-table-tools.md) (#73, §5)

**Before using these tools at an event**

- [ ] [Rehearse on the merged web build](docs/plans/features/README.md#milestone-2-rehearsal)
      with Owner, Admin, two Staff accounts and separate players. Test live
      access revocation, compare held printouts and final standings, and
      record the build and outcome in [delivery status](docs/delivery-status.md).
- [ ] Run the authenticated adjudication scenarios (§0) and check the new
      player results on iOS and Android (§8).
- [ ] Confirm who can see [private conduct history](docs/audit-policy.md#private-conduct-history)
      and how long to keep it (§5). Use test data only until then.

### Milestone 3 — Publication and communications

**All five features have merged.** Local `pnpm check` passed at `fab88d01`
on 2026-12-15 (1,992 tests). The tests simulated provider responses.
The merged build still needs rehearsal with controlled inboxes and physical devices.

- [x] [F12 · Set publication audiences and decklist timing](docs/plans/features/F12-publication.md) (#78, §6)
- [x] [F13 · Record tournament events, show pairing alerts and track delivery retries](docs/plans/features/F13-outbox.md) (#79, §7)
- [x] [F14 · Publish eligible decklists at tournament completion by default](docs/plans/features/F14-decklist-publication.md) (#80, §6)
- [x] [F15 · Email staff invitations and personal tournament links on request](docs/plans/features/F15-email.md) (#82, §§3, 7)
- [x] [F16 · Add opt-in native push, result reminders and notification preferences](docs/plans/features/F16-push.md) (#81, §7)

**Before enabling external delivery**

- [ ] Reset any pre-production database with older F13 delivery rows before
      deploying F16 (#81). Reseed or resubmit older decklists with the card
      catalog available so F14 can record recognized cards and list codes (#80).
- [ ] [Rehearse a held round, release, retry and rewind](docs/plans/features/M3-rehearsal.md)
      on one merged build. Check recipients, duplicate suppression, stale links
      and when results and lists appear. Record capture and provider outcomes
      separately in [delivery status](docs/delivery-status.md).
- [ ] Verify [invitation email](docs/invitation-email.md#rehearsal) with both
      Clerk token paths, account switching, a controlled inbox, signed receipts
      and bounce suppression. Check [native push](docs/environment.md#native-push-f16)
      on physical iOS and Android devices, including permissions, foreground
      alerts, background delivery and opening a notification from a cold start.
- [ ] Measure [outbox throughput](docs/outbox.md#receipts-and-operations) at
      capacity. Simulate slow invitation sends alongside pairing pushes and
      check for alerts that expire in the shared queue.

### Milestone 4 — Discovery and scale

- [ ] F17 · Add structured venues, timezones and location search (§6).
      This can start independently.
- [ ] F18 · Import entrants in bulk with preview, duplicate detection and
      row-level errors. Reuse the admission rules settled in F3 and F8 (§3).
- [ ] F19 · Add named invitation lists, acceptance and ordered waitlist
      promotion. Reuse F15 delivery and existing capacity and payment rules (§3).
- [ ] F20 · Assign tables manually and extend pairing controls using F9's award rules (§1).
      Preserve bracket structure and decide explicitly which published edits are safe.
- [ ] Measure registration bursts, pairing, standings, cut and rewind at
      target field sizes before advertising supported capacity. Verify keyboard,
      screen-reader and small-screen workflows at those sizes (§10).

### Milestone 5 — Additional formats

- [ ] Choose a pilot audience and define its scoring, seating, advancement
      and recovery rules before extending the engine. Evaluate draft pod
      seating and pod-constrained pairings first. Treat multiplayer Commander
      and team competition as separate proposals.
- [ ] Scope advanced convention operations independently (§4). Keep the
      existing correction boundary (§1) unless a separate decision reopens it.

### Later work — Judge tools

- [ ] Explore web deck checks from a pairing, with access to both submitted
      lists and the existing time extension control. Revisit a dedicated
      workspace only if a task needs more than the current screens provide.
- [ ] Revisit mobile judge tools after the merged web workflows pass rehearsal.

### Parallel release work

- [ ] Verify the deployed build, authentication, QR flows, monitoring,
      dependency exposure and recovery (§0). Check the identity provider's
      verified-email contract before relying on automatic claims (§3).
- [ ] Keep real-money registration closed pending settlement and recovery
      exercises, charge-level reconciliation, an exception queue for Owners and Admins
      and live configuration verification (§9). Free-event work can proceed.

## 0. Delivery guardrails

Cross-cutting foundations are listed under "Completed foundations" below.
The open work separates missing coverage from deployment verification.

- [x] Add [organizer browser scenarios](apps/web/e2e/organizer-adjudication.spec.ts)
      for a forfeit, a no-show followed by a correction, and a DQ (#75).
- [ ] Run both scenarios against an authenticated deployment. Playwright
      [discovered the tests](docs/delivery-status.md#f9-adjudication-local-integration-checks-2026-12-13)
      locally. Verify the live journal, roster and final standings.
- [ ] Verify web browser/SSR and native Sentry capture, with readable source
      locations, in the intended deployments/builds. Wiring is merged and a
      setup-script run was previously reported; event receipt and source-map
      verification are not recorded (`docs/error-monitoring.md`).
- [ ] Enable and verify Convex exception reporting. The recorded blocker is
      the Convex Pro integration requirement; confirm the current team plan
      and target deployment before carrying that blocker forward. No backend
      Sentry wiring is delivered merely by configuring the client DSNs.
- [ ] Verify the Vercel production deployment end-to-end. First confirm
      `CONVEX_DEPLOY_KEY`, root directory `apps/web`, workspace-root install,
      and the environment contract. The pnpm build command and `srvx` start
      script are merged; deployment success is not recorded. Exercise SSR,
      sign-in/auth recovery, registration, result entry, and a user-facing
      refusal; record the URL, deployed SHA, and outcome.
- [ ] Configure and verify the custom domain, including DNS, TLS, auth
      origins, and payment redirects. Account-side setup remains unverified;
      universal links in section 8 depend on a stable domain.
  - [ ] Print join links and QR codes from the canonical domain: they are
        built from `window.location.origin` today
        (`tournament-manager/join-link.ts`), so a poster printed from a
        Vercel preview stops working with the preview. Source the origin
        from a public env var once the domain exists
- [x] Cover invite rotation and disabling, obsolete links, QR sharing and
      signed-out private-event access in the browser suite (#51, `66d4cd72`).
- [ ] Extend browser coverage for approval, waitlist, rejection and paid entry.
- [ ] Repeat web and native join checks against the release candidate,
      including guest claims, payment handoff and scanning on physical devices (§8).
- [x] Clear the six critical dependency advisories identified by H5 (#55).
- [ ] Re-audit production and tooling dependencies, triage remaining high
      advisories and add a recurring check with owners and expiring exceptions.
- [x] Validate all 145 public Convex return contracts counted in #61 (M5).
      Keep the export and field-leakage tests green for new functions.
- [x] Drain match revisions in batches before deleting the parent match,
      including histories longer than 64 entries (#64, L1).
- [ ] Rehearse recovery on an isolated copy and document the restore procedure.

## 1. Result and adjudication foundation

Player reports, staff corrections and judge awards share one result model.
Staff make participation decisions separately from score corrections (§5).

- [x] Add a match policy to each phase (best-of-1/3/5, default 3, pre-start
      editable — see CONTEXT.md "Match Structure"): `bestOf` on
      `tournamentPhases` (required field — reset the dev DB), a Match
      structure selector in the phase editor, and shared rules in
      `@paper-pairings/shared/match-structure`
  - [x] Configure Best-of-X / match structure per phase
  - [x] Derive valid result entry from the phase policy instead of hardcoding
        0–2 game wins: `requireValidMatchResult` in the one result writer
        enforces each side ≤ required wins and non-drawn games ≤ X, byes and
        the test simulator award structure-relative scorelines, and both
        result-entry UIs cap inputs at the required wins (the drawn-games ≤ 3
        bound landed with game-draw tracking in the adjudication model below)
  - [x] Define whether draws are allowed for the phase type: fixed by phase
        type, not configurable — equal game wins is a valid Swiss match draw
        at any structure (0–0 in best of 1, 2–2 in best of 5) and never valid
        in single elimination; recording drawn games themselves lands with the
        adjudication model below
- [x] Replace the wins-only result shape with a normalized adjudication model
  - [x] Track game wins, game losses, and game draws: `gameDraws` flows from
        both entry surfaces through `applyMatchResult` onto the match-player
        rows, audit lines, standings, and every scoreline display
  - [x] Compute match-win and game-win percentages from match/game points so
        drawn games count (MTR Appendix C)
  - [x] Exclude byes from a player's percentages where they feed opponents'
        tiebreakers: cumulative `byeCount`/`byeGameWins` produce the
        bye-excluded feed variants, while a player's own GWP keeps their
        byes' awarded games (MTR literal)
  - [x] Break residual perfect ties with a per-player random value fixed for
        the tournament instead of registration time: `tiebreakRandom` on the
        registration, hashed from the tournament seed and the user's stable
        publicCode (player number for seeded test players) so same-seed
        pairings stay reproducible across reseeds
  - [x] Record played results, byes, drop concessions, forfeits, no-shows
        and DQ losses with explicit per-player outcomes (#75). An intentional
        draw is a played draw. A double no-show gives both players a loss.
  - [x] Keep immutable result revisions and identify the current result:
        append-only `matchResultRevisions` with `currentResultRevisionId` on
        the match and an optional organizer correction note; the match-player
        rows stay the denormalized hot read model
  - [x] Preserve the previous result in the organizer audit trail for active-round overrides
- [x] Remove opponent result confirmation — the confirmed match status,
      mutation, audit event, hook, and player UI are gone; the reporter stamp
      stays for provenance and disputes resolve through organizer override
- [x] Compare ranking ratios exactly when building standings. Opponent
      order no longer changes a cut qualification (#58, H1).
- [x] F6 · Confirm Swiss draws in web, native and staff entry (#67).
      Record a pre-play intentional draw as 0–0–3 and a drawn first game
      after extra turns as 0–0–1. Both write paths reject 0–0–0.
      Best-of-three suggests 1–1–1 and allows an explicit 1–1–0 when
      game three never started. See [Reported Result](CONTEXT.md).
- [x] Show who reported each result in Overview and explain that it counts
      immediately. Staff must review a newer report before overriding it (#67).
- [x] Show staff invitations as pending until sign-in with the invited
      address. Track email delivery separately in §7 (#67, #82).
- [ ] Decide whether to expose final-round power pairing as a pre-start
      option and how to explain structure-relative bye scores to players.
      Preserve the current [engine rules](CONTEXT.md) pending that decision.
- [x] Result corrections are active-round-only by design (decided 2026-08-12):
      organizers override results in the open round, and rewinding the latest
      untouched round reopens the previous round for fixes — including
      re-drawing a cut by rewinding the next phase's first round. Mistakes
      buried under completed rounds stand and a completed tournament is
      final, so no forward standings-recompute or cutoff-correction mechanism
      exists (see CONTEXT.md "Rewind")
  - [x] Allow organizers to enter or override results during the active round
  - [x] Recompute standings when an active round is completed
  - [x] Rewind the latest untouched round and reopen the preceding round
- [x] Complete real-event drop and adjudication handling
  - [x] Allow organizer and player drops during an event
  - [x] Keep a dropped player's current pairing available so its result can still be reported
  - [x] Record a mid-round drop as an immediate concession: both drop entry
        points route through `concedeUnfinishedMatchOnDrop`, awarding the
        opponent required-wins–0 as a "concession" revision (no
        per-tournament configuration) with a typed `match_conceded` audit
        event; a finished match is reported before the drop or fixed by
        organizer override afterwards.
  - [x] Block rewind for played results, forfeits and no-shows. Rewind can
        remove automatic byes, drop concessions and DQ losses with the
        pairing. Drops and DQs survive (#75, [Rewind](CONTEXT.md)).
  - [x] Replace bracket loser-revival with walkovers (see ADR 0001): bracket
        advancement is now by game winner regardless of participation status,
        and pairing the next round awards a departed seat-holder's scheduled
        opponent the match as a required-wins–0 bye
        (`planSingleEliminationPairings`); walkovers chain — a seat pair with
        no live player advances nobody and a final can be won by walkover —
        and a bracket with no live players refuses another round, offering
        tournament completion instead. Dropped players keep the placement of
        the seat they reached: completing the walkover round stamps their
        elimination there (rewind clears and re-completion re-records it, and
        reinstates restore it), and bracket standings rank a walked-over
        seat-holder as eliminated in the round they were absent from
- [x] F8 · Admit late entrants after the opening Swiss phase's first pairing
      and before its final pairing, including while pairings are held (#74, §3).
  - [x] Give one loss for each generated round, including the open round.
        Score it as zero wins against the phase's required wins. Count it in
        the player's own record and GWP. Exclude it from both percentages
        fed to opponents.
  - [x] Keep existing pairings, slips and round count unchanged. A missed
        round has no opponent, table or bye. The entrant plays from the
        next pairing. Rewind keeps the seat and removes only the deleted
        round's loss (see [Missed Round](CONTEXT.md)).
- [x] Let organizers break and rebuild unpublished Swiss pairings. Automatic
      results follow the rewind rule above. Staff can pair eligible players
      or award a bye. Publication and completion wait until every eligible
      player has an opponent or a bye. Late entrants cannot be paired in a
      missed round (#74). Cancellation freezes pairing edits (#75).
- [x] Expand tournament-engine invariant tests
  - [x] Cover rematch avoidance and unavoidable-rematch behavior with deterministic cases
  - [x] Cover distinct byes, max-capacity Swiss standings, drops, cutoffs, and bracket rewinds
  - [x] Add randomized/generative tests across field sizes, seeds, rounds,
        drops, and brackets: `generative.convex.spec.ts` derives every
        scenario from fixed seeds via the engine's own PRNG (failures name
        the seed and shape). Pure layer: 150 in-memory Swiss tournaments
        against `buildSwissPairings` (partition, determinism, MTR bye
        choice, and zero rematches whenever one is provably avoidable —
        every paired player having met fewer than half the paired field
        guarantees a rematch-free matching exists) plus 300 random walkover
        plans against `planSingleEliminationPairings`. Full-stack layer:
        seven randomized tournaments driven through the real mutations
        (random field sizes/parities, round counts, best-of, mid-round drop
        concessions, between-round drops, top-8 cut, bracket walkovers,
        completion), checking every completed round against the
        `recomputeStatsThroughRound` oracle and playoff-advancement
        ordering. A deterministic coverage probe asserts the fixed seeds
        keep exercising drops, concessions, byes, draws, walkovers, and
        guaranteed-rematch-free rounds, so generator drift cannot silently
        drain coverage; validated by mutation-testing the bye rule (3 of 4
        tests catch it)

## 2. Phase structure and cuts

Cuts and brackets per the 2026-08-09 domain-modeling session (see `CONTEXT.md`
and `docs/adr/0001-bracket-walkover-to-scheduled-opponent.md`). Bracket
walkover behavior itself landed with the adjudication model in section 1.

- [x] Keep a held bracket printable and preserve its seats on reinstatement.
      A player who dropped before seeding stays outside that bracket (#76).
- [ ] Fix the “Missed cut” label for a player reinstated after a bracket
      with no cut was seeded without them. Their placement is correct (#76).
- [x] Decouple cuts from phase types (reset the dev DB: a phase feeding the
      playoff now stores its cut explicitly — validation defaults a missing
      one to top-8 — and a single-elimination phase stores a null round count
      resolved from its entering field at start, like a dynamic Swiss phase)
  - [x] Allow a top-N or points-bar cut before any following phase type:
        `validPhaseInputs` accepts a cutoff on any phase with a following
        phase, defaulting to no cut between Swiss phases and a top-8 cut
        into single elimination, and progression applies the finished
        phase's configured cut uniformly through
        `cutoffPartitionForNextPhase` whatever the next phase's type
  - [x] Remove the special-cased top-8 cut in favor of an ordinary cut to 8:
        `topEightCutFromStandings`, the fixed 8-player/3-round constants,
        and the hardcoded "Quarterfinals" are gone — bracket seeding
        (`buildSingleEliminationPairings`, standard order for any power of
        two), round count (log2 of the field), and the first-round name all
        derive from the entering field (the interim playable-size gate this
        step added was itself removed by the bracket generalization below)
  - [x] Warn in the UI when a points-bar cut feeds a single-elimination
        phase: the phase editor keeps every cut option on a playoff-feeding
        phase (a phase newly put in front of a playoff is pre-filled with
        the default top-8, and an explicit "No cut" sends the whole
        surviving field into the bracket) and shows the
        unpredictable-bracket-size warning under a points bar or no cut
- [x] Generalize single-elimination brackets (CONTEXT.md "Bracket" is now
      implemented as written)
  - [x] Support any entry size of at least 2: the bracket is the smallest
        power of two that fits the field, standard-seeded
        (`buildSingleEliminationPairings`); the interim
        `isPlayableBracketSize` gate and the top-N-cut-into-playoff size
        restriction are gone, and a configured top-N cut no longer imposes a
        pre-start player floor — a short field just plays a short bracket
  - [x] Give the highest seeds first-round byes when the field is short
        instead of skipping the phase: unfilled lowest seats award their
        scheduled opponents — by construction the highest seeds — the same
        pairing-time Bye a walkover records
  - [x] Complete the tournament instead of playing a one-player phase: the
        next-phase entry shortfall is now uniformly "fewer than two entering
        players" whatever the phase type, refusing the round and offering
        completion
  - [x] Generalize bracket round names (Round of 16, Quarterfinals,
        Semifinals, Finals): named from the round's structural position —
        rounds remaining in the resolved bracket — so chained-walkover
        thinning can't misname a stage, with `Round of ${2^n}` above eight
        seats
- [x] Allow single elimination as the first phase, seeded from the tournament's
      random seed (reset the dev DB: bracket matches store a new field). The
      phase editor and backend accept a lone single-elimination phase — it must
      still be the final phase, so a bracket-first tournament is bracket-only —
      publishing and starting no longer require a Swiss phase, and
      startTournament pairs the bracket from `firstPhaseBracketSeedOrder`: the
      per-player `tiebreakRandom` already derived from the tournament seed, so
      a rewound round 1 re-pairs the identical draw. Landing it exposed and
      fixed a pre-existing bracket bug: seat winners were read back in table
      order, which hoists byes (no table) out of position and corrupted the
      bracket halves whenever a round had two or more byes (e.g. any six-player
      field — the top two seeds met in the semifinal); bracket matches now
      store an explicit `bracketSeat` that next-round pairing reads instead
- [x] Lower the 16-phase cap to 8 (the largest real events need 5–6, so 8
      leaves headroom): the shared `MAX_TOURNAMENT_PHASES` the phase editor
      already used is now the single definition — backend validation and the
      `phasesInOrder`/deletion read bounds import it — and the derived
      per-player history bound is now the explicit
      `MAX_MATCHES_PER_PLAYER = MAX_ROUNDS × MAX_TOURNAMENT_PHASES` (128,
      formerly a literal 256) shared by pairing history, standings recompute,
      match logs, and profile results

## 3. Player identity and admission

Guest enrollment, invitations, favorites, email, and payments need a player
identity that can exist without an authenticated account and can later be
claimed by one.

- [x] Separate tournament player identity from authenticated users (reset the
      dev DB: registrations now point at a new `participants` table; see
      CONTEXT.md "Participant"/"Guest"/"Claim" and ADR 0002)
  - [x] Add a player/participant entity with an optional linked user: the
        `participants` table carries at most one linked user, exactly one
        participant exists per account (created lazily by
        `ensureParticipantForUser`), and a Guest is a participant without one
  - [x] Store normalized contact email and organizer-provided display name:
        guest-only fields written by `createGuestParticipant` (the email
        normalized with the same rule as invitations);
        `participantPublicIdentity` resolves names through the user for
        linked participants and never exposes an email
  - [x] Point registrations at the participant identity: `participantId`
        replaces `userId` on registrations (indexes renamed to match), every
        user-keyed read hops through `participantForUser`, and seeded test
        players are now Guests — the synthetic test users are gone
  - [x] Define how a guest participant is claimed or merged after account
        creation (ADR 0002): claiming is automatic at sign-in by
        verified-email match, mirroring invitation acceptance —
        registrations repoint and the guest row is deleted — and merges are
        whole-guest-or-nothing: a guest sharing a tournament with the
        claiming participant stays unclaimed, preserving the
        one-registration-per-participant-per-tournament invariant; covered
        by `participants.convex.spec.ts`
- [x] F3 · Record attendance separately from registration and participation (#65).
      Check-in defaults off and the setting locks at the first meeting or
      pairing. Overview and Registrations show totals and link to the
      searchable list of players awaiting a decision.
  - [x] When enabled, recheck all active seats before the first meeting and
        round one. Staff can check someone in, include them with a reason,
        undo a decision or explicitly remove them. Absence triggers no
        automatic drop, refund or loss.
  - [x] Audit decisions and reject stale edits. Claims retain attendance,
        leaving the field clears it and rewinding round one reopens review
        with valid decisions intact.
- [ ] F18 · Preview and validate a bulk field before enrollment.
- [x] Preserve active membership roles on invitation acceptance (#54, H2).
- [ ] Plan ownership transfer and offboarding while retaining an active
      owner. Defer custom roles and organization charts beyond F7.
- [x] Centralize registration and participation state transitions
  - [x] Keep entry status separate from competitive participation status
  - [x] Reserve pending, waitlisted, confirmed, cancelled, and rejected entry states
  - [x] Reserve active, dropped, eliminated, and disqualified participation states
  - [x] Add write-side transitions and authorization for every supported
        state (2026-08-19): the roster verb module now covers the review-flow
        entry states — organizer-only approveEntry (pending/waitlisted/
        rejected → confirmed, capacity-guarded, seat counter maintained;
        waitlisted approval doubles as manual promotion and rejected approval
        is the sanctioned rejection reversal), rejectEntry (declines an
        application, removes a confirmed player and releases the seat, or
        bars a cancelled row from re-entering — every arm lands in
        "rejected", which registerSelf refuses to re-enter), waitlistEntry
        (pending → waitlisted), and player withdrawal of a pending/waitlisted
        application through cancelEntry — each routed on effect projections
        (model/registrations.ts), with typed audit events
        (registration_approved/rejected record previousEntryStatus) and thin
        organizer endpoints; covered by entryTransitions.convex.spec.ts.
        The way in landed with the approval admission mode below
        (registerSelf files pending applications when
        registrationRequiresApproval is on).
  - [x] Enforce seat capacity, cancellation, paid entry and refund guards.
        Webhook fulfillment controls purchased seats. Organizer enrollment
        has its own fee exemption.
  - [x] Keep decklist collection optional for admission and start (#60).
        A missing list is review work for staff. Submission has its own
        deadline and confirmed-entry check (§6).
  - [x] F8 · Preview missed rounds and the first eligible pairing in
        Registrations. Staff supply a name, optional claim email and reason.
        Recheck capacity and use the enrollment fee exemption. Check-in
        stays frozen and self-registration stays closed (#74, §1).
  - [x] F9 · Keep a disqualified entrant's seat occupied even after rewind
        to registration. Block re-entry and reinstatement (#75, §5).
- [ ] Dismiss an open organizer drop confirmation if the player becomes
      ineligible to drop (#76).
- [ ] Add invite-only admission modes
  - [x] Support public, unlisted, and private tournament visibility
  - [x] Make event public codes random (2026-10-13, CONTEXT.md "Public
        Code"; PR #51): tournaments and conventions get a 6-character Crockford
        base32 code minted through a uniqueness check instead of a
        sequential counter, so unlisted events can't be walked by code.
        It shares the invite code's alphabet and normalizer
        (`model/codes.ts`), and `/join/<code>` takes either kind
        (`resolveJoinCode`, told apart by length; a public code resolves
        only for viewers who could open the event page). User codes stay
        numeric, and a private event's invite grant stays separately
        revocable (regenerate or disable) without touching the event's
        public code. The dev DB was reset for the string `publicCode` and
        required `seed` on 2026-11-04
  - [x] Add the organizer's join QR code on web (2026-10-13, CONTEXT.md
        "Join QR"; PR #51): the settings share card follows visibility — a public
        or unlisted event shares `/join/<public code>`, a private one its
        invite link — and both it and the Overview open a QR dialog with
        PNG download and a print sheet (`qrcode.react`). The QR code shows
        only while registration is open. Regenerating or disabling the
        invite link now asks for confirmation, since it kills printed codes
        too; covered by `e2e/invite-links.spec.ts`
  - [x] Add join-by-link/code invitations (2026-08-22, CONTEXT.md "Invite
        Link"): one shared join code per tournament in its own
        `tournamentInvites` table — a bearer secret, kept off the tournament
        document and out of public projections — granting view
        (`getPublicTournament`) and registration (`registerSelf`) access
        whatever the visibility, so it is the way into a private event.
        Codes are Crockford base32 (lookalike-tolerant normalization, so a
        code read aloud survives typing) minted/rotated/disabled from a
        settings-page card; `/join/<code>` resolves and forwards to the
        event page with `?invite=` riding through sign-in redirects. The
        grant never overrides entry decisions (a rejected row stays
        rejected), capacity, lifecycle gates, or setup secrecy; covered by
        `inviteLinks.convex.spec.ts`
  - [x] Add organizer approval and rejection of pending registrations
        (2026-08-19): a pre-start `registrationRequiresApproval` toggle in
        tournament settings (reset the dev DB — required field on
        tournaments) makes registerSelf file a "pending" application — no
        seat taken, no participation status, `registration_requested` audit
        event, capacity still gating, and a cancelled row re-registering
        re-enters as pending rather than retaking its seat. Organizers
        review from the Registrations tab: approve / move to waitlist /
        reject actions on the row menu, rendered from server-computed effect
        projections with per-arm reject confirmation wording. Players see
        pending/waitlisted/rejected states on the event page (with
        application withdrawal), a "Request to register" button under
        approval mode, and their open applications in the home listing with
        a status badge (listMyTournaments now includes pending/waitlisted
        rows)
  - [x] Surface pending applications for organizer review (2026-09-16): the
        Registrations tab's toolbar gains a single-select status chip
        (Pending review / Waitlisted / Confirmed / Active / Eliminated /
        Dropped / Disqualified / Cancelled / Rejected) applied server-side —
        `listRegistrationPage` walks the
        `by_tournamentId_and_entryStatus_and_awaitingReview` index under an
        entry-status filter (creation order, so a filtered list pages
        newest-first like the unfiltered one) and the existing
        `by_tournamentId_and_entryStatus_and_participationStatus` index
        under a participation status's prefix, and `searchRegistrations`
        narrows on the same columns (now search-index filter fields), so the
        filter sees the whole history rather than the pages loaded so far
        and composes with the search box. On paid events a Payment chip
        narrows both walks on `tournamentRegistrations.paymentStatus`, a
        mirror of the newest order's status that every order write keeps in
        step, and that a row entering or leaving the confirmed state
        re-derives (`syncRegistrationPaymentStatus`,
        `syncRegistrationPaymentStatusFor`; the roster's Payment column
        reads it too, never the orders table). A confirmed seat whose
        newest order closed unpaid (canceled or expired) mirrors nothing,
        since the seat was taken another way and owes nothing for that
        order — a comped seat, an enrolled or restored entry whose checkout
        lapsed. A search-index filter field, and a row-budgeted post-filter
        on the list (reset the dev DB: a registration whose order predates
        the mirror shows no payment state and never matches the chip until
        that order is next written or the row crosses the confirmed
        boundary). "Pending review" is the review
        queue (CONTEXT.md "Review Queue"): a pending row carries
        `awaitingReview` only until the organizer decides it, so an approved
        entry awaiting its payment on a paid event — or one filed by a
        direct checkout — is pending without being review work. The row
        menu's approve/waitlist/reject actions act in place, and each filter
        has its own empty state. The Registrations tab in the manager subnav
        carries a count of applications awaiting a decision
        (`getPendingReviewCount`, capped at 99+, zero once the tournament
        leaves the registration lifecycle and the decisions with it), so
        review work is visible from anywhere in the manager
  - [x] Bar re-entry to a private event after organizer removal
        (launch-blocking, completed 2026-08-19): rejecting is the bar — the
        roster menu's "Reject registration" acts on a cancelled row (closing
        the standing invitation registerSelf honors), and on pending/
        waitlisted/confirmed rows, every arm landing in "rejected", which
        registerSelf refuses until an organizer approves the row again;
        write side and re-entry refusal spec-covered in
        entryTransitions.convex.spec.ts
  - [ ] Add waitlist promotion (manual promotion exists — the organizer's
        approve action confirms a waitlisted row, capacity-guarded; this
        item is the automatic/ordered promotion when a seat frees, and
        should also revisit registerSelf's full-event behavior, which today
        refuses applications at capacity instead of auto-waitlisting them)
- [x] Enroll players as guests or by email without requiring an account
      (2026-10-27, CONTEXT.md "Enrollment", "Awaiting Player Details", ADR
      0002 amendment): before play, Registrations offers two actions — "Enroll
      player" (email only) and "Add guest" (name only) — both seating a
      confirmed, capacity-counted entry exempt from in-app entry payment
      (`entryFeeExempt` persists through Claims and organizer
      reinstatements). Pre-start email enrollment seats the Guest keyed by
      the address, never linking an existing account, so each such
      enrollment starts in one organizer-visible state, "Awaiting player
      details"; the Claim links the account and stamps the account's name
      onto the entry — it runs on every authenticated mutation, and both
      apps run the sign-in at the root as soon as the viewer is verified
      (`useEnsureUserRow` in `@paper-pairings/core`) and again when a Guest
      appears under the viewer's email while the app stays open
      (`hasUnclaimedGuest`), so opening the app suffices and an enrollment
      made while it is open is claimed as it lands. A player's own
      registration or checkout into an event where a Guest carrying their
      email holds an entry takes that entry over (the targeted Claim,
      `claimGuestEntryInTournament`), never a second seat, and a confirmed
      entry handed over that way is answered as the registration by both
      — the checkout reports `registered` and takes no payment. "Continue as guest" names an unresolved entry for one event
      (`organizerNamed`, honored by the re-stamp and by the Claim on a live
      entry; dropped for the account's name once an account holder's entry
      is cancelled or re-entered), keeping its seat, history, fee treatment,
      and contact email. Starting
      the event and seating a player meeting refuse while any active entrant
      has no name; the organizer board lists them with the resolutions. An
      account always has a name (`users.name` is required: a first sign-in
      without one is refused, a later one keeps the stored name), so only
      an email enrollment is ever nameless. A
      cancelled row for the identity (the account's or the Guest's) is
      re-entered; pending/waitlisted/rejected rows are refused toward the
      review verbs. Metered by the `enrollPlayer` bucket. Covered by
      `guestEnrollment.convex.spec.ts`, the names gate in
      `tournaments-player-identity.convex.spec.ts`, and the web dialogs in
      `enrollment-dialogs.test.tsx`
- [x] F15 · Let staff send, resend or revoke a personal tournament link
      during registration (#82). Only the matching verified address can use
      it. Opening the link reserves no seat and leaves approval, capacity,
      badge, Guest Claim and payment rules intact. Links expire after seven
      days or when registration closes, whichever comes first. Resending
      replaces the link. Rewinding round one never restores it.
- [ ] Revisit pay-later enrollment separately. Named lists, invitation
      acceptance tracking and ordered waitlist promotion remain in F19.
- [x] Ignore explicitly unverified email addresses for guest claims,
      invitation acceptance and `hasUnclaimedGuest` (#69).
- [ ] Verify both [Clerk token paths](docs/invitation-email.md#rehearsal)
      supply `identity.emailVerified` on web and native. Personal links and
      staff invitations issued or resent with email enabled require `true`.
      Guest Claim and manual staff invitations issued with email off still
      accept a missing flag.
- [ ] Return the existing registration when Register or checkout follows
      a successful claim at sign-in. Skip the sign-in update to the user
      record when nothing changed (enrollment review, 2026-11-04).
      (The double-seat path left by the all-or-nothing Claim is closed:
      `heldOrClaimedEntry` refuses to re-enter an account's cancelled row
      while a Guest under the account's email holds a live row in the
      event, for registerSelf and the entry checkout alike.)
- [ ] Persist organizer favorite players across tournaments
  - [ ] Decide whether favorites are scoped to an organizer or the organization
  - [ ] Filter pairings, registrations, and standings by favorites

## 4. Event hierarchy and conventions

Model conventions and other umbrella events as first-class containers instead
of overloading a tournament or relying on naming conventions. Tournaments must
remain usable on their own and keep their own registration, phases, rounds,
results, and standings. Core landed (see ADRs 0003 and 0004): the `conventions` entity
with badge registration and badge fees through the shared payment engine,
parent-child attach/detach, configurable badge gating for child-event
registration, the organizer convention workspace, and the public landing page.

- [x] Add an umbrella-event entity that can contain multiple tournaments
  - [x] Support conventions without allowing recursive nesting (a generic
        umbrella-event kind discriminator is deferred; pre-production makes
        adding one later free)
  - [x] Store the container's name, description, date range, visibility, and
        lifecycle (timezone deferred — nothing app-wide is timezone-aware
        yet; epoch ms rendered browser-local, same as tournaments)
  - [x] Allow a tournament to belong to zero or one umbrella event
  - [x] Define cancellation and deletion behavior without silently changing
        completed child events (cancel leaves children attached and running;
        delete force-detaches and preserves them)
- [ ] Add convention-level event management
  - [x] Create a child tournament from a convention and attach or detach an
        existing tournament with permission checks (move = detach + attach)
  - [x] Apply F7 organization membership to conventions and their child events (#69).
  - [ ] Reuse convention venue and schedule defaults while allowing each child event to override them
  - [ ] Detect obvious scheduling conflicts when the same player registers for overlapping child events
- [x] Add convention organizer and public surfaces
  - [x] Show all child events with their registration state, schedule, capacity, and lifecycle status
  - [x] Add convention-scoped navigation and an organizer overview across all child events
  - [x] Add a public convention landing page with schedule and event discovery
  - [x] Preserve direct tournament URLs and standalone discovery for child events
- [x] Add composable convention ticket types and door sales (ADR 0004,
      merged in PR #23): per-type price/capacity, sale and admission windows,
      included child events, and ticket selection at registration/Checkout.
      The convention stays in `registration` throughout its live run until
      completion or cancellation; there is no separate start action.
- [ ] Convention follow-ups deliberately out of v1
  - [ ] Badge approval/waitlist flows (the shared entry-status validator
        already admits the states)
  - [ ] Convention invite links for private conventions
  - [ ] Guest badge enrollment
  - [ ] Multiple passes per participant, pass upgrades, and per-type refund
        deadlines, if needed; the current model allows one badge per participant
- [ ] Decide whether convention deletion should preserve badge history as
      tournament deletion now preserves player history. The current
      convention delete checks settled payments and detaches children, but
      does not apply the tournament's test-event/unpublished-empty gate.

## 5. Judge operations and player conduct

Staff can grant time, adjudicate a match or record a formal penalty directly
where they manage the table or player. Audit the action itself. There is no
call queue, assignment step or separate Judge tab. Table status alone must
never change a result or standings.

- [x] F7 · All three active roles can run every event in their organization,
      including private tournaments, without individual assignments (#69).
      Direct links and open tabs respect loss of access.
  - [x] Owners and Admins manage the profile, Admin and Staff invitations,
        Stripe access and manual payment recovery. Staff can still perform
        event actions that trigger automatic refunds.
  - [x] Reserve [workspace archive](docs/organization-archive.md) for Owners
        after events close and payments settle. Organization hard deletion
        is unavailable. Existing event deletion rules still apply.
- [x] Add per-match time extensions (#53, CONTEXT.md "Match Time Extension")
  - [x] Record the duration, reason, issuing staff member, and timestamp for every extension
        (on the match; every grant, edit, and removal is a
        `match_time_extension_changed` audit row)
  - [x] Show the adjusted match deadline to affected players (web player
        controller and native match page timer pills, with a "+N min" marker)
  - [x] Audit edits or revocations instead of replacing the original action silently
  - [x] Allow all three roles to manage extensions and test audit attribution (#69).
- [x] F9 · Award forfeits and no-shows in Pairings (#75).
  - [x] Leave participation unchanged after a forfeit. A no-show drops
        each absent player by default. Staff can keep either player in.
        Correcting the result leaves participation unchanged.
  - [x] Give both absent players a loss with no games played. Neither
        advances in a bracket. A double loss in the final leaves no champion.
- [x] F9 · Disqualify a confirmed entrant during play from Registrations.
      Require a private reason and second confirmation. Audit the decision
      and award a loss only for an unresolved current match (#75).
  - [x] Remove the player's placement. Keep completed results, opponents'
        tiebreakers and the event on the player's profile. Once a cutoff
        meeting seats players or the bracket is paired, leave vacancies open.
  - [x] Preserve the DQ through corrections and rewind, even if rewind
        removes the automatic loss (§§1, 3).
- [x] F10 · Record formal rulings from Pairings and Registrations (#76).
  - [x] Keep warnings separate from scores. Save a penalty and its reviewed
        F9 action together, or link an earlier decision once per affected player.
  - [x] Keep history with the participant through guest claims. Audit each
        history page and prior-event lookup. Append amendments and voids
        without changing results or participation.
  - [x] Restrict history to active staff in the owning organization, including
        its convention events. Expire private records 12 months after completion
        or cancellation. Preserve journal references and competitive results.
- [ ] Confirm the [conduct policy](docs/audit-policy.md#private-conduct-history)
      before using real records. Review organization scope, the 12-month
      period and events left open indefinitely. Standalone DQ reasons stay
      in the staff journal outside the private record expiry.
- [x] F11 · Search the round by table or player. Show adjusted deadlines and
      empty tables in Pairings and Overview's outstanding tables (#73).
  - [x] Let staff mark or reopen a published, unresolved table. Record the
        actor, time and optional note privately. An empty table leaves the
        active play count but still needs a result and blocks completion.
  - [x] Keep reporting open to both players and staff. Clear the flag on a
        result, including an award, or on rewind or cancellation. Preserve
        the staff journal. F16 suppresses reminders at empty tables (§7).
- [x] Test permissions, cross-event privacy, stale decisions, missed rounds
      and flag clearing across judge actions (#73–#76). See the local
      [adjudication](docs/delivery-status.md#f9-adjudication-local-integration-checks-2026-12-13)
      and [conduct](docs/delivery-status.md#f10-conduct-local-integration-checks-2026-12-13) checks.

## 6. Publication, location, and discovery

Keep event discovery separate from what visitors can see on the event page.

- [x] F12 · Add tournament publication settings (#78).
  - [x] Keep tournament visibility separate from lifecycle
  - [x] Store per-round pairing release state
  - [x] Support manual or automatic release of newly generated pairings to players
  - [x] Let organizers restrict pairings, standings and decklists independently
        to confirmed players, including dropped and eliminated entrants.
        Keep the latest completed standings visible while new pairings are held.
  - [x] When collecting decklists, default to sharing at tournament completion.
        Also offer sharing at tournament start or keeping lists private.
  - [x] Enforce the same audience rules on event pages, profiles and player
        queries. Preserve staff access in management views.
  - [x] Publish released matches and the latest completed standings on the
        event page (#52). Public and registered standings reveal the cut
        together on release. Entrants retain their own eligibility and
        concession information. Organizers can see held pairings (#59, M1).
  - [x] Project schedule, detail, child-event and personal reads explicitly.
        Keep private ranking inputs out of public results (#59, #61).
- [ ] Check email-shaped names in registered standings separately from
      public redaction. Check rename behavior after rewind and measure
      match-player read costs at capacity.
- [x] Page schedule, organizer history and player entries beyond previous
      caps. Distinguish upcoming events from open registration, including
      convention door sales (#62, M4).
- [ ] Add structured paper-event location data
  - [ ] Store venue name and structured address fields
  - [ ] Store timezone and optional normalized place/coordinate data
  - [ ] Show the location on public and player-facing event surfaces
  - [ ] Add indexes/read models needed for later location filtering
- [ ] Add upcoming-tournament filters
  - [x] Format (Format chip on the public schedule and organizer tables)
  - [x] Date range (Start date chip under More filters)
  - [ ] Location
- [x] Finish decklist submission and publishing
  - [x] Store one structured decklist per confirmed registration. Each
        accepted player resubmission replaces the previous list in place.
  - [x] Provide player decklist create/edit/read flows
  - [x] Give staff a missing-list queue, inspection, corrections with
        reasons, preserved originals and reversible paper or guest exceptions (#60, M3).
  - [x] Accept player edits until the earlier of the configured deadline
        and actual start. Recheck the server clock and revision on write.
        Rewinding round one permits edits again if the deadline allows.
  - [x] Validate structural bounds and normalize duplicate card rows server-side
  - [x] Audit initial submissions and resubmissions
  - [x] F4 · Preview pasted lists for any format on web, flag line errors
        and confirm draft replacement separately from submission. Keep the
        source text only when it matches the submitted boards (#70).
  - [x] Enforce legality by default on web, native and direct player saves.
        The server checks each revision against the current policy and
        records the verdict at acceptance (#70).
  - [x] Let all three roles switch to manual review before play. Show
        warnings, separate flagged submissions from missing lists and
        compare saved verdicts with current checks after changes. Audit
        policy changes and staff corrections. Missing lists still allow start.
  - [x] Ship [automated card checks](docs/decklist-legality.md) for all six
        Constructed formats (#71). Send unverified submissions to staff. For
        Draft and Sealed, check the 40-card minimum and review pools manually.
  - [x] Cache the Scryfall catalog for local web and native previews (#71).
  - [x] F14 · Show searchable, read-only lists on web and native under
        F12's audience and timing rules (#80). Search and direct links
        show only eligible current submissions, including staff corrections.
        Exclude disqualified players, exceptions, missing or illegal lists
        and unresolved card names. Keep originals and correction reasons private.
- [ ] Verify [preview cache reuse](docs/delivery-status.md#card-preview-storage-2026-12-12)
      after a browser or app restart. The recorded restart tests used
      simulated storage.

## 7. Domain events and communications

Keep audit, in-app notices, email, push, analytics and monitoring independent.

- [x] F13 · Record versioned events in a [durable outbox](docs/outbox.md)
      alongside each change. Keep the organizer journal separate (#79).
  - [x] Cover registration changes, tournament start, pairing generation
        and publication, clock changes, reminders, results, rewind,
        completion and cancellation.
  - [x] Resume interrupted delivery batches, track attempts and receipts
        separately and recheck eligibility before retrying. Park uncertain
        sends for reconciliation.
  - [x] Announce a newly published pairing on web and native. Show a brief
        toast outside Match and keep reporting on Match. No inbox or pairing emails.
- [x] F15 · Send [invitation email](docs/invitation-email.md) only when an
      organizer sends or resends a staff or personal invitation (§3, #82).
      Track provider acceptance and delivery separately. Suppress revoked
      or superseded invitations and block further mail after permanent bounces.
- [ ] Decide whether to email confirmed registrations or waitlist promotions
      (F19). Review event cancellations and refund outcomes separately.
      Keep automatic emails off until decided.
- [x] F16 · Add opt-in [native push and result reminders](docs/outbox.md#native-push-and-result-reminders)
      (#81).
  - [x] Manage permissions, token rotation and one preferred device. Retire
        only the invalid token version.
  - [x] Recheck access on tap before opening the tournament, match, result
        form or round history. Offer a web link to the parent convention
        when the player can view it.
  - [x] Notify players at tournament start, pairing publication and optionally
        the first clock start. Combine start and automatic first-round release.
        Show table and opponent details only for released pairings with
        detailed previews enabled.
  - [x] Schedule opt-in reminders from each table's adjusted deadline plus
        the organizer's offset. Suppress them for paused clocks, empty tables,
        reported or adjudicated matches, cancellations and rewinds. Allow
        one reminder per player, match and channel across schedule changes.
  - [x] Apply account preferences, event overrides, time zone and quiet hours
        to optional notices. Keep live status and reporting available after opt-out.

## 8. Event-day outputs and client parity

- [x] F1 · Print held or published pairings and result slips without
      releasing the round or starting the clock (#66).
  - [x] Default to last-name order and offer numeric table order. Include
        the full field regardless of search filters or pagination.
  - [x] Print one slip for every numbered table, including reported tables.
  - [x] Print completed, released standings in stored rank order.
  - [x] Recheck access and the selected round before printing. Re-pairing
        and rewind invalidate previews. Publication alone keeps sheets valid.
- [ ] Verify the system print dialog and physical output on Letter and A4.
      Isolated Chromium and WebKit rendering covered all four formats (#66).

[Optional F2 · Standings CSV](docs/plans/features/F2-standings-csv.md)
has no downstream dependency. Revisit if an organizer needs an external
spreadsheet or reporting handoff.

- [x] F5 · Complete the native player workflow (#68).
  - [x] Show current match and player meetings
  - [x] Display the round timer and applicable match extension above
        the native match content (#53).
  - [x] Keep Match one tap away alongside Standings, History and Deck
        when applicable.
  - [x] Show the latest released standings and personal match history.
        Distinguish awarded outcomes from unreported matches.
  - [x] Report a result with F6 draw confirmation. Preserve unfinished
        scores across tab changes and clear them for a new match (#67).
  - [x] Drop from History with a concession warning when applicable.
        Web and native send `expectedDropToken` so a changed seat or
        pairing requires fresh confirmation without revealing a held opponent.
  - [x] View, edit and resubmit both deck boards with F4 feedback. Keep
        drafts across tab changes and retries, and review newer revisions
        before replacing them.
  - [x] Preserve the active tab and draft when Android text size changes.
        Clear stale native drop warnings when the event changes or ends (#72).
- [x] Show missed rounds, double losses and disqualification status to
      players on web and native (#74, #75).
- [ ] Check those outcomes on iOS and Android against the merged web build.
      Compare history and standings before and after publication and rewind.
- [ ] Run the [registered player rehearsal](apps/native/README.md#registered-player-rehearsal)
      on iOS and Android. Compare web and native standings, history, held
      drops and draw entry. Check drafts through policy changes, delayed
      updates, corrections, deadlines and reconnect. Verify focus, large text,
      VoiceOver, TalkBack, keyboard and safe areas.
  - [x] Add Maestro flows for free registration and deck resubmission
        (`22-deck`) and dropping during held pairings (`23-held-drop`) (#68).
  - [x] Verify the [Standard fixture](apps/native/e2e/run.mjs) with
        `22-deck`. [Both saves passed](docs/delivery-status.md#native-player-rehearsal-2026-12-12)
        automatic checks with enforcement on in the iOS simulator and
        [Android emulator](docs/delivery-status.md#android-font-changes-and-maestro).
  - [x] Compare the registered player workflow with web. All 23 Maestro
        flows passed on the [iOS simulator](docs/delivery-status.md#ios-and-web)
        and across runs on the [Android emulator](docs/delivery-status.md#android-and-web-2026-12-13)
        (#72). Physical scanning and payment handoff remain open.
  - [ ] Finish the [physical phone checks](docs/pilot-device-checks.md#player-workflow)
        with VoiceOver and TalkBack.
- [x] Let two players track life on one phone, even offline or signed out
      (#83). The counters face opposite sides of the table, start at 20
      and resume on the same device. During a tournament, show the round
      clock with pauses, overtime and the player's time extension.
  - [x] Give each player a gear menu to confirm a reset or return to the
        app. Tapping the clock leaves both totals unchanged (#85).
  - [x] Let either player review [life history](apps/native/README.md#life-history)
        while the other keeps counting (#87). Group each player's taps
        until two seconds of inactivity, omit changes that cancel out and
        archive games with score changes on the device at reset.
- [ ] Check simultaneous taps on both halves of a physical phone. Verify
      the tracker clock and event notification settings against a live
      round on the merged build. The Android emulator used a test clock.
- [ ] Refine the native experience
  - [x] Handle authentication and primary loading states
  - [x] Respect native safe areas
  - [x] Use a black background for OLED screens and preserve tournament
        selection across tabs and deep links (#84).
  - [x] Put account controls and notification preferences in Settings.
        Keep account defaults separate from event overrides. An open editor
        stays with its original event when the player switches tabs (#85).
  - [x] Return to the open event and its selected page from the
        [Tournament tab](apps/native/README.md#tournament-tab). Back returns
        to the list. Use native tabs on iOS and a floating bar on Android
        with blur on Android 12 and newer (#86).
  - [ ] Rebuild existing Android development clients for `expo-blur` before
        the next device rehearsal (#86).
  - [ ] Complete the visual/design pass
  - [ ] Add robust error and empty states across every workflow
  - [ ] Define and implement offline/read-cache tolerance
  - [ ] Fix or drop the native app's web target: `expo export --platform web`
        fails in the router's static render (`requireNativeComponent` is not
        a function), so the native build script and the CI smoke check export
        ios+android only
- [ ] Join events from the native app (`docs/plans/qr-join.md`; its PR 0,
      PR 1, and PR 2a labels are plan stages, not GitHub PR numbers)
  - [x] Add the native join screen for free and approval-mode events
        (2026-10-13; PR #51): `/join/<code>` resolves either code kind
        (`useJoinCode`), shows the event summary and the one action
        `deriveJoinAction` picks, and registers or files the application in
        the app; paid entry hands off to the web event page
        (`EXPO_PUBLIC_WEB_ORIGIN`). The event page's not-registered dead
        end now renders the same panel, and the native event route is
        `tournaments/[code]` to match the web. `@paper-pairings/shared/app-links`
        parses join URLs and bare codes for the scanner, and the client
        clock and `useStableQuery` moved into core
  - [x] Add the native QR scanner (`expo-camera`; needed a dev-client
        rebuild; the camera itself still needs physical devices). PR #51:
        `/scan`, opened from home's header and its empty state,
        with the viewfinder, torch, camera permission states, haptics, and
        "Type a code instead", all through one pure intake
        (`@paper-pairings/shared/scan-intake`) that never opens a foreign
        URL. Its simulator-reachable paths passed in the Maestro suite at
        `ba289b1` against the personal dev deployment, 2026-11-04, on the
        third full run (the first two each lost one flow to the sign-in
        failure below, and each such flow passed on rerun)
        ([record](docs/delivery-status.md)); the camera itself is
        unverified until the physical runs below
  - [ ] Offer the targeted Claim from the join panel: when a Guest under the
        viewer's email holds the seat but the viewer's own row is absent and
        the event is full, closed, or badge-gated, both panels show the gate
        while registerSelf would hand the seat over first. Needs a
        viewer-scoped signal from the backend. Reachable only through an
        unclaimable Guest (a collision elsewhere after an email change), so
        deferred from the council review
  - [ ] Give the join derivation the private-event grant: an organizing-team
        member with no row who opens their own private event's public code
        is offered Register, which `registerSelf` refuses ("Tournament is
        not open for registration"). Needs `visibility` and an invite-grant
        flag as derivation inputs so the panel reads "invite required"
        instead. Organizer-only, and the server already refuses clearly, so
        deferred from the third council review
  - [x] Move the web registration panel onto the shared join-state
        derivation, preserving coverage for each registration and payment
        state (the plan's PR 3). PR #51:
        `deriveRegistrationAction` in core decides the web panel,
        `deriveJoinAction` is its native projection, and
        `tournament-public-page.test.tsx` pins every panel branch as a
        characterization row. At `ed73394`, against the personal dev
        deployment on 2026-11-04, the registration e2e specs passed and the
        native Maestro suite passed on rerun (the first run was 16/17, one
        flow lost to the sign-in failure below)
        ([record](docs/delivery-status.md))
  - [ ] Offer "Open in the app" on the mobile web event page reached
        through `/join`, until universal links exist
  - [ ] Pay in the app: Stripe Checkout in `expo-web-browser`, returning
        through a `paperpairings://` deep link, with the payment-status
        dispatch shared from core
  - [ ] Claim `/join/*` as universal links (blocked on the custom domain,
        the Apple Team ID, and the Android signing cert)
  - [ ] Run device E2E with Maestro (EAS Workflows supports it), so the
        scanner and payment device matrix stops being manual. Partial, in
        PR #51: `apps/native/e2e/` runs the PR 2a deep-link matrix and the
        scanner's simulator-reachable paths, seeded on the dev deployment
        and signed in through a dev-only ticket link
    - [x] iOS simulator deep-link matrix: passed 17/17 on an iPhone 17 Pro
          simulator (iOS 26.5) at `2b3d36a` against the personal dev
          deployment, 2026-11-04, and again at `5a6cf8e` (the third council
          round's fixes, PR #51), 2026-11-08, across a full run and reruns of
          the flows the sign-in failure below took
          ([record](docs/delivery-status.md))
    - [x] Run the complete join and scanner matrix on Android. All 23
          flows passed on the [Android 16 emulator](docs/delivery-status.md#android-font-changes-and-maestro)
          across the full run and a camera-permission rerun.
    - [ ] Investigate the intermittent [Android startup crash](docs/delivery-status.md#android-font-changes-and-maestro)
          on a fresh install and scanner relaunch. Check a release build
          on hardware before the pilot.
    - [ ] Diagnose the intermittent sign-in failure: after the dev-only
          ticket link, home sometimes stays on the auth gate's unverified
          state ("We couldn't verify your account"), or signed out under a
          "[ClerkProvider] Failed to sync native client state: No session
          was found" toast naming the session the link just ended, through
          the flow's 60-second wait. Seen 3 times in about 100 flow runs
          across the 2026-11-04 records and 4 times in 31 on 2026-11-08
          (three in the full run and its reruns, one in the fourth round's
          scanner reruns), hitting `21-scan-typed` once on 11-04 and twice
          on 11-08 and otherwise a different flow each time, and each passed
          on rerun
          ([record](docs/delivery-status.md)). The Clerk provider's native
          state sync racing the link's sign-out and ticket sign-in, or a
          token race between Clerk's `setActive` and Convex validating the
          new session's token; the link is handled in
          `apps/native/src/app/dev/[action].tsx`. A third suspect is the
          flows' own wait: `subflows/signed-in.yaml` waits for "Your
          tournaments", which the previous session's home may already show
          before the link screen is pushed, so a flow can run on during the
          session switch; a marker the dev route leaves on home would close
          that
    - [x] iOS simulator scanner flows (PR 2b): the entry points, the
          permission explainer and refused-state copy, and typed codes
          (a foreign link's toast, a Public Code, a dashed invite, back to
          the scanner) passed with the 17 join flows, 21/21 on an iPhone 17
          Pro simulator (iOS 26.5) at `ba289b1` on `qr/native-scanner`,
          2026-11-04, and again at `5a6cf8e` (PR #51), 2026-11-08, across a
          full run and reruns of the flows the sign-in failure took. After
          the fourth round's runner changes (`39be9c9`; the scanner screen
          changed only in a comment) flows 18 to 20 passed again, and
          `21-scan-typed` passed once its flow waited for the keyboard
          layout before tapping the field — the tap had been landing on the
          keyboard and typing a stray "T"
          ([record](docs/delivery-status.md))
    - [ ] Physical iPhone and Android runs, adding what a simulator can't
          reach: scanning a real Join QR and a foreign QR code, the scan
          lock and re-arm, the camera and torch going off under the join
          screen, the torch, haptics, and granting camera access in
          Settings after a refusal (PR 2b), and the payment round trip
          (PR 4)
    - [ ] Extend `10-private-invite` through registration and assert the
          seated event to catch a dropped `inviteCode`. The new `22-deck`
          covers public registration only. Also test signed-out access via
          a private event's public code and navigation from the scanner
          through "Open the event" and back home on the simulator.
    - [ ] Run the suite in CI or EAS Workflows
- [ ] Add real safe-area support to the web app chrome; ship all parts together
  - [ ] Add `viewport-fit=cover` to the root viewport meta in `apps/web/src/routes/__root.tsx`
  - [ ] Add bottom safe-area padding to SiteShell's fixed bottom-bar chrome
  - [ ] Size SiteShell content clearance to footer height plus the bottom inset
  - [ ] Add top safe-area padding to sticky top bars
  - [ ] Audit every web page in portrait and landscape before enabling the site-wide viewport change

## 9. Payments

Stripe Connect implementation is merged; deployment verification is tracked
separately below and in [delivery status](docs/delivery-status.md). See
`docs/payments.md` and the
`payments.structure.convex.spec.ts` invariants. Architecture: Accounts v2
recipient-configured connected accounts (express dashboard, platform-owned
fees and losses — the legacy Standard/Express account types are deprecated in
favor of these explicit v2 dimensions) with separate charges and transfers:
players pay the platform via Stripe-hosted Checkout, funds hold through the
refund window, and entry fees transfer to the organization when the
tournament completes. Players absorb the platform fee (default 5%) plus a
grossed-up processing estimate (`@paper-pairings/shared/payment-fees`). The
organizer's share is the entry cost per paid seat before absorbed refund fees.

- [x] Decide platform versus marketplace payment architecture
  - [x] Evaluate organizer payout account shapes: Accounts v2 recipient
        configuration with the express dashboard replaces the old
        Standard-vs-Express question; OAuth-linking existing Stripe accounts
        is a deprecated v1 pattern and out of scope
  - [x] Record ownership: the platform is merchant of record and owns Stripe
        fees, dispute handling (§9), and negative-balance
        liability; refunds are automatic per the rules below; tax is out of
        scope pre-launch
- [x] Add entry-fee settings to tournaments: `entryFeeCents` +
      `refundDeadline`, pre-start editable from the settings card with a live
      player-price breakdown, requiring a payouts-ready connection, frozen
      once any order exists
- [x] Add separate order, payment, and refund records with idempotent webhook
      processing: paymentOrders/paymentRefunds/eventPayouts/
      payoutTransfers plus the processed-event table; fulfillment happens
      only in the signed `/stripe/events` httpAction, which re-checks
      capacity at payment time and auto-refunds when the seat is gone
- [x] Add paid registration and organizer payout onboarding: Checkout-based
      registration (approval-mode events charge after approval), Connect
      onboarding from the organization page, and the completion payout sweep
      (per-order transfers with idempotency keys, greedy absorbed-fee
      deduction, live capability re-check, retry by Owner or Admin when blocked)
- [x] Add cancellation/drop refund rules before tournament start: a player's
      first pre-deadline cancel refunds in full (organizer absorbs the
      processing estimate from their payout); a repeat cancel refunds entry
      only; organizer removals always refund in full without flagging;
      cancelling the tournament refunds everyone (withheld repeat-drop fees
      included); mid-event drops never refund
- [x] Reconcile payment state with registration transitions without
      overloading registration status: no new entry statuses — "awaiting
      payment" is a pending entry plus a live order, seats move only through
      the webhook, and hard deletion refuses while money is unsettled
- [x] Record the historical Stripe sandbox exercise (2026-10-04):
      hosted Connect onboarding → thin-event status sync → paid Checkout
      registrations fulfilled by webhook → player-cancel full refund with the
      organizer-absorbed fee → completion payout sweep (two transfers,
      `source_transaction`-anchored, absorbed fee deducted). Surfaced and
      fixed two account-creation requirements (`contact_email`,
      `identity.country`) and the Accounts v2 restricted-key permission.
      The record does not identify a deployed SHA or target environment and
      predates the refund recovery fixes; it is not current-release or
      live-mode verification.
- [x] Implement the signed v2 thin-event endpoint and capability sync
      (`/stripe/account-events`, `STRIPE_ACCOUNT_WEBHOOK_SECRET`) for
      `v2.core.account[configuration.recipient].capability_status_updated`
      and `v2.core.account[requirements].updated` so connected-account
      status stays fresh without polling; the payout still re-checks live
      before every transfer
- [x] Merge bounded refund execution and recovery (PR #40), including
      parked/processing lists, webhook reconciliation, and status checks by
      Owners and Admins (#69). Withdraw unpaid pending entries on start
      or cancellation (PR #42).
      See `docs/refund-recovery.md` for the contract and operator runbook.
- [x] Recheck transfer eligibility before sending, exclude disputed orders
      when safe, reconcile fee deductions and recover interrupted payout
      batches. Uncertain transfers require reconciliation before retry
      (#56, #57, H3–H4). See [payments](docs/payments.md).
- [ ] Give Owners and Admins a consolidated exception queue for unresolved transfers,
      disputes and refunds with a recovery path for each state.
- [ ] Verify the current release against a named Stripe sandbox and deployed
      SHA. Cover direct and approval-mode tournament entry, convention ticket
      purchase, both webhook endpoints, cancel/refund, parked-refund recovery,
      a lost last seat, disputes during interrupted sends, delayed and duplicate
      webhooks, and completion payout. Reconcile each charge against transfers
      and fees. Record redelivery outcomes and provider/event
      references in `docs/delivery-status.md` without credentials.
- [ ] Verify live-mode configuration before accepting real payments: account
      readiness, restricted-key permissions, both endpoint subscriptions and
      signing secrets, HTTPS return origin, and the release revision. A sandbox
      pass alone does not close this gate. The app remains pre-production.
- [x] Give organizers Express Dashboard access through in-app single-use
      login links (`createDashboardLink`)
- [ ] Complete dispute management beyond transfer safeguards (evidence
      submission, post-payout clawback via transfer reversals)
- [ ] Reconcile the estimated processing fee against Stripe's actual
      per-charge fee (balance transactions) before scale — international
      cards cost more than the default 2.9% + 30¢ estimate
- [x] Guard the hardcoded US account country (2026-10-05): a first connect
      must name a country in `SUPPORTED_STRIPE_COUNTRIES` (US only) or it
      is refused before any Stripe call; the payments card says so and
      collects an explicit US-based acknowledgement; the country is stored
      on `organizationStripeAccounts`
- [ ] Cross-border payouts: let organizations outside the US connect and be
      paid (players keep paying in USD). Small–medium: add a country picker
      limited to Stripe's cross-border-payout recipient countries, widen
      `SUPPORTED_STRIPE_COUNTRIES`, and confirm against a sandbox that a
      non-US recipient account with `dashboard: "express"` accepts USD
      transfers (Stripe converts at payout; decide who bears the ~1% FX
      fee). Entry fees stay USD-denominated for the organizer.
- [ ] Local-currency pricing: let an event charge players in the
      organization's currency. Medium–large and separate from the above:
      per-currency Stripe fee estimates and charge minimums in
      `payment-fees` (today's 2.9% + 30¢ and $0.50 floor are US card
      rates), zero-decimal currencies, a currency on entry-fee settings and
      orders flowing into Checkout `price_data.currency`, transfers in a
      currency the platform balance holds (or accepting conversion),
      per-currency payout sums, and every `formatCents` call site
      (`apps/web/src/lib/money.ts` and its native twin
      `apps/native/src/lib/format.ts` are hardcoded to en-US/USD).
- [ ] Let `createEntryCheckout` return to the native app: a
      `returnTo: 'app'` enum that points Checkout's success and cancel URLs
      at a web bounce page linking back into the app
      (`docs/plans/qr-join.md` PR 4)

## 10. Design system and platform polish

The web design foundation is merged: PR #32 supplied the rebrand, theme,
and organizer Overview; PR #33 the shared page layout and workspace restyle;
PR #34 the Radix-based component styling. The Figma ledger records design
work, not deployment or accessibility verification. Current conventions are
in [the design guide](docs/design/README.md).

- [x] Establish the shared web design foundation
  - [x] Share player-facing site chrome through SiteShell
  - [x] Share workspace headers, table states, result badges, and common interaction components
  - [x] Define semantic color, Geist type, radius, and elevation tokens in
        `apps/web/src/styles/app.css`, with light/dark/system theme support
  - [x] Standardize page gutters, reading width, section spacing, and table
        controls through shared components
  - [x] Restyle core organizer and web player workflows using the shared system
- [ ] Finish design guidance and verification
  - [x] Document the merged composition patterns and accessibility expectations
        in `docs/design/README.md`
  - [ ] Consolidate motion durations/easing and audit reduced-motion behavior;
        individual animations and reduced-motion rules already exist
  - [ ] Complete keyboard, focus, screen-reader, contrast, and touch-target
        audits across organizer and player workflows in both themes
  - [ ] Verify responsive layouts and record viewport/theme coverage against
        the release revision; web safe-area work remains in section 8
- [ ] Add bundle budgets and performance regression checks

## Completed foundations

### Delivery guardrails

- [x] Cover organizer progression, corrections, rewind, drops, mid-round
      concessions, invite links, QR sharing, guest claims and adjudication
      in the [browser suite](apps/web/e2e/) (§0).
- [x] Sentry wired into the web and native apps behind optional DSN env vars
      (`docs/error-monitoring.md`)
- [x] Per-identity rate limiting on the self-serve mutation surface,
      structurally bounded queries, and friendly retry-later errors
      (`docs/rate-limiting.md`)
- [x] Committed `.env.example` contracts and typed Convex env declarations
      via `defineApp({ env })` (`docs/environment.md`)
- [x] CI on pull requests (against the merge ref) and pushes to `main`, with
      four jobs: test, checks (single-copy
      guard for react/react-dom/react-native/convex via
      `scripts/check-single-version.js`, lint, typecheck, format), native
      smoke export, and production web build. The local `pnpm check` runs
      dependency, format, type, lint, and test checks; it does not build or
      run browser E2E. The CI web artifact has no runtime credentials and
      is not deployed. Expo's
      `expo install --check` runs weekly in `expo-drift.yml` and files an
      issue, since it tracks npm release state rather than the commit.
- [x] Backend ESLint at zero warnings
- [x] Toolchain pins: Node 24 LTS, pnpm 11.9.0, workspace catalogs (react
      entries stay in lockstep with the `overrides` block), TypeScript 6
      everywhere, `nodeLinker: hoisted` in `pnpm-workspace.yaml`
- [x] `@clerk/expo` pinned exactly at 3.4.6 with a version-qualified Swift 6
      patch so bumps fail loudly; `metro.config.js` reduced to the Sentry
      wrapper
- [x] Vercel build boundary in `apps/web/vercel.json`: `convex deploy` from
      the backend package, explicit web build, `VITE_CONVEX_URL` injection —
      all pnpm
- [x] Lazy-loaded markdown editor, shrinking the settings route chunk from
      493 kB to 15 kB

### Product

- [x] Block [workspace archive](docs/organization-archive.md) while events
      or money remain open and restore access for late payment work (#63, M2).
- [x] Full tournament settings page with pre-start edit rules
- [x] Cancel tournament and hard-delete it with all child rows (deletion is gated to test events and unpublished events with no entries; everything else is cancelled so player history survives)
- [x] Admin Overview as the organizer's live dashboard: status band (round, clock, results in, one advance action), outstanding tables, player-reported results available for organizer correction, and recent activity; the public page is a link
- [x] Markdown event details editing and public rendering
- [x] Synced round timer with organizer controls, progress chip, overtime, and
      web, public and native display, including player-specific extensions (#53)
- [x] Phase player meetings with alphabetical seating
- [x] Append-only typed tournament audit log and paginated organizer Log tab
- [x] Phase add/remove/reorder while the tournament is editable
- [x] Single-elimination playoff phases (seeding since generalized to any
      field size — section 2)
- [x] Phase cuts by rank or match points with rewind support (since
      decoupled from phase types — section 2)
- [x] Public player profiles with privacy controls, past results, and per-round history
- [x] Responsive desktop player controller
- [x] Player-facing tournament match history
- [x] Sticky admin header and sidebar
- [x] Seeded-random first-round pairings
- [x] Registered-versus-capacity counts on relevant surfaces
- [x] Public-code admin URLs
- [x] Paginated registration, pairing, and standings tables with page-size options
