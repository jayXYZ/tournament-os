# Rate limiting and abuse controls

Application-layer rate limiting runs on the official Convex component
(`@convex-dev/rate-limiter`, mounted in `convex/convex.config.ts`). Every
limit — names, budgets, and the reasoning behind each — lives in one place:
`packages/backend/convex/rateLimits.ts`. Mutations opt in by calling
`enforceRateLimit(ctx, "<name>")` as the first line of their handler.

## What is limited

Per-identity token buckets cover the self-serve mutation surface: everything
an authenticated account can call without holding a privileged role, plus the
membership-gated mutations that create rows or storage. Membership is not
treated as a scarcity gate because any account can mint its own organization.

| Bucket                                | Mutations                                                                                                      |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `upsertMe`                            | `users.upsertMe` (runs on every sign-in)                                                                       |
| `pushDevice`                          | `push.register` and `push.prefer`                                                                              |
| `notifications`                       | `push.save` and `push.override`                                                                                |
| `updateProfileSettings`               | `users.updateMyProfileSettings`                                                                                |
| `savePlayerNames`                     | `users.savePlayerNames` (10 burst, 20/hour)                                                                    |
| `registerSelf` / `cancelRegistration` | Tournament and badge entries and requests share these two budgets                                              |
| `shareRegistration`                   | New sharing grants only. Revocation and erasure stay available.                                                |
| `dropSelf`                            | `tournaments.player.dropSelf`                                                                                  |
| `reportResult`                        | `tournaments.player.reportMyMatchResult`                                                                       |
| `submitDecklist`                      | `tournaments.decklists.submitMyDecklist`                                                                       |
| `createOrganization`                  | `organizations.createOrganizerOrganization` (strictest: 3 burst, 12/day)                                       |
| `renameOrganization`                  | `organizations.updateProfile` (5 burst, 12/day). Each new name needs operator [review](organization-review.md) |
| `eventStaffCode`                      | `tournaments.eventStaff.issueCode` (10 burst, 30/hour)                                                         |
| `assignEventStaff`                    | `tournaments.eventStaff.assign` (32 burst, 120/hour)                                                           |
| `inviteMember`                        | All sends and resends, plus staff invitation edits and revocations                                             |
| `profileImageUpload`                  | upload-URL minting + image swap (storage abuse)                                                                |
| `createTournament`                    | `createTournament`, `createTournamentWithPhases`, `createTestTournament`                                       |
| `addSessionTimes`                     | `series.addTimes`, once per session added (150 burst, 150/hour)                                                |
| `createConvention`                    | `conventions.lifecycle.createConvention`                                                                       |
| `seedTestPlayers`                     | guest participant/registration row growth                                                                      |
| `enrollPlayer`                        | `enrollPlayer`, `addGuest`, `admitLatePlayer`, `entrantImport.confirm`                                         |
| `enrollPlayer` (same budget)          | `conventions.registrations.addGuestBadge`                                                                      |
| `exportRoster`                        | Standalone roster downloads (20 burst, 60/hour)                                                                |
| `stripeOnboarding`                    | Stripe Connect onboarding-link minting (strict: 8 burst, 24/day)                                               |
| `refreshStripeStatus`                 | manual Stripe account-status refresh                                                                           |
| `createCheckout`                      | Tournament and badge Checkout sessions share this budget                                                       |
| `checkChargeFee`                      | Owner or Admin fee check (40 burst, 120/hour, up to two GETs)                                                  |
| `checkRefundStatus`                   | Owner or Admin refund check (one Stripe refunds list per call)                                                 |

CSV confirmation rechecks the preview first to determine the exact number of
admissions. It debits the enrollment bucket once per ready row in a single
call before taking any seats. Preview and skipped duplicates cost no tokens.

The `invitationRecipient` bucket also limits enabled staff and player sends
and resends across organizers within one organization. It uses a digest
of the organization ID and normalized address, allows a burst of two and
refills at three per hour. Treat these digests as pseudonymous data.
It is debited when a new email delivery is queued.

The Stripe buckets are debited inside `internalMutation`s fronted by
public **actions** (`payments/connect.ts`, `payments/checkout.ts`, `payments/fees.ts`, and
`payments/refunds.ts` explain why), a deliberate exception to the "first
line of the mutation handler" pattern above. The refund status check debits
once per check, in the mutation that also authorizes it; the check's later
re-read of the row (reporting a webhook that settled it mid-lookup) is a
plain query and costs nothing more.

Per-identity keys use `tokenIdentifier`, so one abusive account cannot
starve anyone else, and the key exists before the `users` row does.
The limits curb scripted writes that grow audit logs, mint storage URLs
or churn registrations. Tune the budgets in `convex/rateLimits.ts`.

The checkout budget allows a burst of 10 attempts and restores one every two
minutes. All tournaments and convention tickets share it for a given player.
See [Testing](#testing) for repeat Stripe sandbox runs.

## What is deliberately not limited

- **Organizer event-day operations** (pairing, timers, result entry, round
  completion, roster changes other than the enrollment operations above): they run in bursts on event day and their
  blast radius is confined to the organizer's own events.
- **Visiting staff operations.** Each successful `eventStaff.revoke` consumes
  a previously metered assignment. Organizers can always remove access.
  `eventStaff.grantTime` and `eventStaff.recordScore` each succeed at most
  once per match, even across assignments.
- **Invite-link management** (`createInviteLink`, `regenerateInviteLink`,
  `disableInviteLink`): organizer-gated and bounded at one `tournamentInvites`
  row per tournament or `conventionInvites` row per convention (creating
  returns the existing row, regenerating rewrites it), so there is no write
  amplification to meter.
- **Queries.** Convex queries cannot write, so they cannot debit a bucket.
  The query surface is protected structurally instead: every public query
  reads through bounded `take()`s, `clampPageSize` on client-supplied page
  sizes, explicit read budgets (`PROFILE_RESULTS_RAW_READ_BUDGET`), and
  viewer-based visibility gates. There are no unbounded `.collect()` calls
  in deployed backend code.
- **Failed mutations.** Convex rolls back all writes — including the bucket
  debit — when a mutation throws, so buckets meter successful calls only.
  Hammering a mutation that always fails is compute abuse, which
  platform-level protection covers.
- **Anonymous / per-IP traffic.** Convex functions never see a caller IP;
  volumetric and unauthenticated abuse is the platform edge's job.

## Behavior when a limit trips

`enforceRateLimit` throws the component's `ConvexError` with
`data: { kind: "RateLimited", name, retryAfter }`. `ConvexError` data
survives production error redaction, so clients can branch on it. Both
clients do so through one helper: `mutationErrorMessage(error, fallback)`
in `@paper-pairings/core` turns a rate-limited rejection into a retry-later
message sized from `retryAfter` ("try again in about 2 minutes"), shows a
string `ConvexError` payload as written (the backend's `userError` refusals,
see `docs/user-facing-errors.md`), and otherwise answers with the caller's
`fallback` for anything the server threw, keeping an error's own message
only when the client itself threw it. Every web mutation-error toast routes
through it (via `useBusyAction` or directly); native mutation flows adopt
it as they land. The helper reimplements the
`isRateLimitError` check against the same payload shape rather than
importing `@convex-dev/rate-limiter`, so its `instanceof ConvexError` test
resolves through each app's own `convex` instance instead of a second copy
pnpm may give the component package.

## Testing

The [Stripe Playwright suite](../apps/web/e2e/README.md#stripe-sandbox) uses
eleven checkouts and ten tournaments per run. After verifying the sandbox,
each worker calls `devSeed:prepareStripeE2E` through the Convex CLI. It calls
it again before the three card hold cases, because eleven checkouts are more
than a full bucket holds. This
internal mutation requires a Clerk development issuer, a Stripe test key
and an active organization whose creator can manage payments. It resets a bucket to full
only when the remaining capacity is below the following thresholds.

- Dedicated Stripe test player — eight `createCheckout` calls and 32
  `upsertMe` calls for sign-ins and page loads.
- Selected organization's creator — seven `createTournament` calls. The
  creator shares this development bucket with their manual tournament creation.

Normal limits apply throughout each test. The helper does not change provider
limits or any other identities' buckets.

`convex/rateLimits.convex.spec.ts` covers exhaustion, per-identity
isolation, refill over time, and the rollback-on-failure semantics. Suites
construct their harness through `createConvexTest()` in
`convex/specHelpers.runtime.ts`, which registers the component alongside the
app schema — a suite built any other way fails at its first rate-limited
mutation. That helper performs runtime imports, so it must never be bundled
as a deployment entry point; the extra dot in its filename is what excludes
it (the Convex CLI skips entry-point basenames containing more than one
dot, the same rule that excludes the spec files themselves).

Device detachment can run after sign-out. It accepts only a private random
installation capability, deletes at most one row, returns no device state
and creates no rows. It stays outside authenticated buckets so exhausting
a refresh budget cannot prevent revocation.
