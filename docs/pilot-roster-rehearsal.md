# Personal invitations and a standalone roster on loopback

Run this before the provider checks in [Invitation email](invitation-email.md).
It exercises F15, F19, F23 and F29 together on a private, invite-only event
with two free places, required publisher ID and eligibility, and an automatic
waitlist. See [registration fields](registration-fields.md) and
[registration-only events](registration-only.md) for the operating rules.

## Reproduce

Use Node 24, installed pnpm workspace dependencies, cached Playwright
Chromium and a cached Convex local backend. From the repository root,
choose two consecutive unused loopback ports. Leave credentials, mail
settings, tracing and debug logs off. The example uses 49855 and 49856.

```sh
git rev-parse HEAD
node -v
pnpm -v
export FIELD_BACKEND="$HOME/.cache/convex/binaries/precompiled-2026-12-17-eff3605/convex-local-backend"
FIELD_PORT=49855 RAYON_NUM_THREADS=2 GOMAXPROCS=2 pnpm exec node scripts/pilot/roster.mjs
```

Expect exit zero, `Closure, answer deletion and three CSV comparisons passed`
and a cleanup message. On failure, inspect the reported line in the
[runner](../scripts/pilot/roster.mjs). It omits raw errors because navigation
diagnostics can contain invitation links. Start again with a fresh instance.

## What the run checks

- The organizer publishes, saves a named draft and sends personal invitations.
  A different verified account and an unverified account with the invited
  address both fail. Resend and revoke invalidate open previews. Direct
  preview and submission calls also fail with those credentials or old
  links. Reissuing a revoked link leaves the original invalid.
- Capture, preview and a submission missing required answers leave acceptance
  empty. The matching players submit through the web form. The organizer
  sees acceptance alongside **Test capture only**, including both queued
  entries. Revocation after acceptance preserves the seat. Replaying the
  first submission cannot duplicate it or restore it after cancellation.
- Answers start private. The first waiting player shares, stops sharing and
  shares again while an owner watches. A second owner loses the open view
  and query access on membership deactivation. The first owner retains
  access. Another entrant cannot read the filing.
- Invitations for the last two applicants go out in reverse submission
  order. After a confirmed player cancels, ticket 1 takes the seat with
  the same filing, answers and consent. Ticket 2 stays waiting and blocks
  closure. Its holder withdraws. The organizer closes registration, the
  unused preview expires, and both holder and owner reads end. The run
  waits for deletion of all answer rows with four admission records and
  no payment orders.
- Three actual Chromium downloads must match literal two-column CSVs byte
  for byte. The expected names are Alpha and Bravo at capacity, then Bravo
  and Charlie after promotion and again after closure. This excludes
  waitlisted and cancelled entries, addresses, list labels, aliases and
  private answers even during sharing. Each download is deleted after comparison.

## Scope and limits

The [shared browser harness](../scripts/pilot/browser.mjs) serves the web
bundle in memory at 127.0.0.1:49723. Separate Chromium contexts subscribe
to the disposable backend with synthetic identities. The runner uses public
APIs for setup and independent reads. A [temporary fixture](../scripts/pilot/roster-fixture.ts)
counts rows and simulates deactivating a second owner. The app has no
owner removal workflow. This checks the response to lost access.
Capture stores no body,
so the fixture renders the current captured delivery again, checks the
text and HTML links, and returns the reference in memory. Only the path
and fragment open on loopback.

This run substitutes Clerk and Start adapters, disables crons and uses the
local scheduler. It does not verify live sign-in, provider delivery or
receipts, seven-day expiry, payments, native clients, production deployment
or load. No credentials or invitation links belong in retained results.

## Local results on 2026-12-19

The run at `bf602d0edec5d3e20aaf6731f19dcf13b459b19c` on
`dev/pilot-readiness` through #153 (`580ad0ca`) passed all steps above.
It used macOS 27.2.1 arm64, Node 24.24.0, pnpm 11.9.0, Chromium
151.0.7922.34 and the backend shown above. The sampled peak was
19,876 KiB. After exit both ports were free and the disposable project
and scratch directories were gone.

At `fff0296a1e08f0d6110fd99fc708829e62f69e04`, the same command passed
again after reconciling the shared helper with the weekly fixture at
`add2df8e`. The [weekly rehearsal](weekly-venues.md#repeat-the-browser-check)
then passed both date changes on the same ports with a fresh instance.
Both runs reported cleanup and the ports were free after exit.

The expanded roster run at `d59f2aa6dbd9a134de5890fcd40ca7fc0cf2caa4`
passed in the same environment. It also checked private lookup denial,
the organizer's pending label before acceptance, the new capture version
on resend, timestamp-only roster filenames and export denial for an
entrant and the deactivated owner. Both ports were free after cleanup.
