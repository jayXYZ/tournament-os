# Payments (Stripe Connect)

Paid event entry, built on Stripe Connect. Two kinds of event sell entries
through one shared engine: tournaments (entry fees) and conventions (badge
fees). The money tables (`paymentOrders`, `paymentRefunds`, `eventPayouts`,
`payoutTransfers`) carry an exactly-one-of owner pair
(`tournamentId`/`conventionId`) matching `registrationId`'s table;
`model/paidEvents.ts` is the one seam that resolves a row back to its owner,
and the domain rules in `model/payments.ts` are structural over either doc
(shared event fields follow ADR 0003; convention prices come from the ticket
types in ADR 0004). Everything below applies to both kinds unless it says
otherwise. The invariants are pinned by
`packages/backend/convex/payments.structure.convex.spec.ts`; the behavioral
suites are `paymentsConnect` / `entryFeeSettings` / `paymentsCheckout` /
`paymentsRefunds` / `paymentsPayouts` / `paymentsSweeps` /
`paymentsWebhookRoute` / `stripeSignatures` / `conventionPayments`
`.convex.spec.ts`.

## Delivery and verification status

The payment engine, Connect onboarding, signed snapshot/thin-event handlers,
and refund recovery code are merged into `main`. PR #30 merged the Connect
updates; PR #40 merged refund recovery; PR #42 merged withdrawal of unpaid
pending entries during start/cancel sweeps.

The roadmap records a Stripe sandbox exercise on 2026-10-04 for tournament
Checkout, account sync, cancellation/refund, and completion transfers. That
record lacks a deployment identifier and tested SHA, and predates the later
recovery fixes. It does not verify the current release, convention ticket
purchases, or live-mode configuration. [Delivery status](delivery-status.md)
preserves the record and defines the evidence needed for the next pass.

Current-release sandbox verification and live-mode readiness remain open in
roadmap section 9. The setup instructions below describe required
configuration. Native players can join free events, apply for approval and
request a place on an automatic waitlist in the app. When `EXPO_PUBLIC_WEB_ORIGIN` is set, the [join screen](../apps/native/src/components/join-event-view.tsx)
opens the web event page for payment. [App returns](#native-tournament-checkout)
are disabled by default.

## Repeat cancellation warnings

`getMyRefundFlag` and `getMyBadgeRefundFlag` check for a full refund for
the player's own earlier cancellation of the same event. A `pending`,
`needs_attention` or `succeeded` refund counts. A failed refund or a
refund for a lost seat does not.

When the flag is set, the registration page warns players that if they
pay again and cancel by the refund deadline, only the entry or badge cost
is refundable. After the deadline, cancelling returns nothing. The flag
alone cannot tell players that the earlier refund reached them.

Web shows the warning for direct entry, including personal invitations,
and paid queue requests. An application alone needs no payment. The
warning appears when an approved player can pay, including when resuming
Checkout. Badge sales show it when a paid pass is available or the player
can complete a badge payment. A badge request alone needs no payment.
Native uses the same tournament wording.

**Local verification on 2026-12-18.** On the pinned checkout revision
`f1414b07`, web component tests reproduced the receipt claim with a
pending refund's flag. At `d3fcdd2dfa2434bcc4bff746c652e1a752f2d735`,
`VITEST_MAX_WORKERS=2 pnpm check` passed 2,612 tests. Focused runs covered
83 backend tests (`paymentsRefunds` and `conventionPayments`), 165 web
tests (both public pages and `payment-route`) and 19 native
`payment-return` tests. In-memory Convex queries returned the same flag
before and after mocked settlement. Component tests used mocked query
results in jsdom. No deployment, provider, browser session or device was
used.

At `17a429f42d848b3fd6ae5c901e0a5ae57d8ce181` on the same date, the
focused web suites passed 170 tests. Five additional cases covered an
unfinished direct entry payment, sold-out and off-sale passes, and pending
badges with an expired order or closed registration. Only the payable
entry displayed the warning in those five cases.

## Web Checkout return

The tournament and convention pages read the signed-in player's current
registration or badge alongside `getMyEntryOrder` or `getMyBadgeOrder`.
For a confirmed entry the query looks up its seat purchase. Otherwise it
looks up the latest order for that entry. Reopening a Checkout link can
therefore show a later outcome. The URL's `session_id` does not select
the purchase.

The queries take no clock. `cancelOutcomes` gives the outcome up to and
including the refund cutoff, the outcome after it, and the cutoff. The app
picks a side from its own clock and calls the result `cancelOutcome`
(`@paper-pairings/shared/cancel-outcome`). The cancel mutation decides again
from the server clock and refuses a cancellation whose terms have changed.

- While either query loads, the page waits. An `awaiting_payment` order
  still needs confirmation. A `paid` order with a confirmed entry shows
  registration success. An `authorized` order says the card is on hold.
- An order can show `requires_payment` before payment or while a completed
  Checkout awaits confirmation. Players who just paid should wait for the
  page to update and contact the organizer if unsure. Players who haven't
  paid can return to the event or convention page to review their options.
  Only `expired`, `failed` and `canceled` orders show the retry message.
- A lost capacity race queues a full refund. Cancelling after the refund
  deadline queues none. Both can show `paid` with a `cancelled` entry and
  `cancelOutcome: null`. These reads cannot tell the player whether a
  refund is due or in progress. Players who expected a seat or badge
  can contact the organizer about their registration or charge.
- A `partially_refunded` order confirms that some money came back. A repeat
  cancellation can return just the entry or badge cost. If the organizer
  then cancels the event, the fee refund can settle first. The order view
  does not identify which part settled. Only `refunded` confirms the full
  payment was returned.

**Local verification on 2026-12-18.** At `370a7f0d603ab9793ca98f187674f1d4dfdfe2eb`,
`VITEST_MAX_WORKERS=2 pnpm check` passed all 2,338 tests. The four focused
backend suites (`paymentsCheckout`, `paymentsRefunds`, `paymentsSweeps` and
`conventionPayments`) passed 110 tests using in-memory Convex and a mocked
Stripe gateway. Both event types reproduced the refund outcomes above through
the public event lookup and player queries, including fees settling first.
The [route tests](../apps/web/src/components/payment-route.test.tsx)
rendered both pages in jsdom with mocked query results. Together with the
payment return auth tests, 21 web tests passed. This exercise did not use
a payment provider, a deployment, a browser session or a native device.

## Delayed Checkout settlement

Keep delayed methods disabled pending provider verification. A completed
session can still be unpaid. A retry detaches it into `supersededSessionId`
while Checkout tries to expire it. Neither `requires_payment` nor an unpaid
return proves failure. If expiry cannot be confirmed, wait for settlement.
A matching success still goes through the normal seat and refund checks.
An expiry event during replacement does not cancel the filing.

A matching `checkout.session.async_payment_failed` has the same effect
before and after detachment. Direct orders fail and their pending entries
or badges close. A fresh filing must pass admission again. Ordinary
post-approval orders, including those for approved badges, keep their approval and frozen price and can start a
new session. Timed offers close and release capacity even after approval.

### Reviewing older pre-production orders

1. Confirm the environment and deployed revision. Look for a pending entry
   or badge whose latest order is `requires_payment` with a
   `supersededSessionId` and no `stripeCheckoutSessionId`. Record the order,
   attempt and session IDs for review. A failed replacement after expiry
   can look identical.
2. In the corresponding Stripe test account, match the session ID and
   `metadata.orderId` to the order. Check the PaymentIntent, charges,
   refunds and event history. For a paid or processing payment, conflicting
   evidence, an unknown result or a newer attempt, stop and reconcile.
   Never clear the session or request another payment on that evidence.
3. For a confirmed async failure, match the provider event ID to
   `stripeWebhookEvents`. That table records delivery without the session
   payload. If missing, an authorized operator can request redelivery of
   the original signed event after the fix is deployed. An already recorded
   ID will be ignored even after deployment. Do not delete receipts,
   invent event IDs or edit the order by hand.
4. For a previously consumed failure on disposable fixtures, start with
   fresh test data. If the filing must be retained, escalate for a reviewed,
   one-off internal repair. It must recheck the unchanged order, attempt,
   session and pending filing in one transaction and apply the failure
   rules above, including the payment audit and offer counts. No repair
   command runs automatically. Verify the resulting order and entry,
   remaining capacity and absence of any successful charge before retrying.

## Organization permissions

Owners and Admins can connect and manage Stripe, open the dashboard,
review payouts and refunds, check processing fees and refund status, and
retry settlement.
These permissions follow the organization that owns each event, even
when a different workspace is selected in the sidebar.

Staff can see whether fees are available and set entry and ticket prices.
All three roles can remove entrants and cancel events. The same automatic
refund policy applies to every role. Only the Owner can archive the
organization, after all events close and payments settle.

## Processing fee checks

In **Organization profile → Payments → Review processing fees**, Owners and
Admins can review tournament entries and convention badges, newest payments
first. Use **Load more charges** to continue. Opening the list reads local
records only. Match the order reference and event, then select **Check fee**
on one order. Give the order reference to the platform operator for help.
Never share keys, Checkout links, payer details or raw Stripe responses.

The view shows the original estimate and, once verified, the actual fee
and check time. The platform absorbs any excess and retains any savings
relative to the estimate. The check cannot
change the player's price, seat, refund, dispute, organizer deduction,
transfer or payout. It does not establish settlement or clear exceptions.

- **Pending** means Stripe hasn't returned the expanded transaction. Wait
  and check again. [Asynchronous capture](https://docs.stripe.com/expand/use-cases)
  can leave it null even after payment. The transaction's own pending funds
  status does not prevent reading an itemized fee.
- **Unavailable** can mean a lookup failure, missing configuration or an
  unsupported breakdown. Retry later. If it persists, have the operator
  check the platform key, pricing plan and fee report. The server logs
  only a failure category for thrown errors, such as access or connection.
  IC+ pricing needs Stripe's Payment fees report. Empty or mixed fee
  details stay unresolved.
- **Invalid or mismatched** records require operator investigation. Verify
  the account, mode, original charge, PaymentIntent, transfer group, currency,
  amount and transaction source in Stripe. Never issue a replacement payment
  or adjust a payout from this view. If an order changed during a check,
  review its new state before trying again.
- Only a verified result is stored. A failed check leaves the actual fee
  unknown. Reloading shows the saved result. Concurrent checks can
  read Stripe twice, but the first verified result is final for the order.
  Escalate conflicting evidence to the platform operator.

Each check makes at most one SDK [charge lookup](https://docs.stripe.com/api/charges/retrieve)
with `balance_transaction` expanded, using the existing platform key
without a connected-account header. Stripe SDK 23.4.0 can retry a closed
connection (`ECONNRESET` or `EPIPE`) once even with `maxNetworkRetries: 0`.
Allow up to two GET attempts per check. The lookup covers the
recorded charge on paid, refunded, partially refunded and disputed orders.
Stray payments on superseded sessions remain separate refund cases.
The [original charge](https://docs.stripe.com/api/charges/object) excludes
later refund and dispute activity. We require full USD capture, a matching
[balance transaction](https://docs.stripe.com/api/balance_transactions/object)
and USD `stripe_fee` lines accounting for the entire fee. The server stores
the verified cents and references in `paymentOrders.chargeFee`. The estimate
in `amountBreakdown` remains the only processing fee used in settlement.
No new webhook subscription, scheduled sweep or data reset is needed.

### Local verification on 2026-12-18

Revision `ec37651f6ca73a9228ad01d183bf147240644a3e` passed
`VITEST_MAX_WORKERS=2 pnpm check` (2,338 tests). The focused runs passed
190 tests across nine backend payment suites and eight organization profile
tests. The fee suite used synthetic Convex orders and a Stripe SDK double
with only charge retrieval. It covered both event kinds, original fee
deductions after cancellation, permission and order changes during lookup,
duplicate references, mismatches, delayed results and repeat calls.
No Stripe API, sandbox or deployed environment participated.

After integration through #119, revision `318839d0fe395d0867780959385497c07ac56cc5`
passed `VITEST_MAX_WORKERS=2 pnpm check` (2,368 tests). Focused runs passed
192 backend payment tests and 29 web tests covering the organization profile,
payment returns and both routes. These checks used local fixtures only.

### Provider rehearsal still required

On a named isolated sandbox and deployed SHA, verify all of the following
before relying on the view. The installed Stripe SDK is 23.4.0 with API
`2026-12-16.endive`. Keep that pin when comparing with newer docs.

1. Verify the platform restricted key can retrieve the charge and expand
   its transaction. Stripe [lists](https://docs.stripe.com/keys/permissions-reference)
   `charge_read` for charge retrieval and `balance_read` for direct transaction
   retrieval. Confirm the actual expansion permissions and a refused read
   without granting connected-account access or adding write privileges.
2. Confirm the first page and **Load more charges** show only paid orders
   with a payment timestamp, newest first, including later refunds and disputes.
   Check a direct entry, an approval entry and a badge. Compare the captured
   total, group, original transaction reference, fee lines, net and signed
   difference with the platform Dashboard. Include an international card
   where supported and record any simulated pricing limitations. Check
   dynamic payment methods separately. Verify both [charge ID formats](https://support.stripe.com/questions/getting-started-with-stripe-through-a-third-party-platform)
   (`ch_` and `py_`) where available.
3. Check immediately after payment and after transaction availability.
   Record whether a delay was observed. Repeat the check and race two
   authorized viewers. Confirm one saved observation, no provider writes
   and no new request on a saved result.
4. Repeat around refunds, dispute delivery and payout completion. Verify
   the original fee stays separate, existing refund and transfer arithmetic
   holds, and the player and Staff views reveal no fee observations.
   Record revision, environment, sanitized references and outcomes. Live
   configuration and actual live pricing remain separate verification gates.

## Payment exceptions

Select the organization in the web workspace and open **Organization profile**
→ **Payment exceptions**. Owners and Admins can review tournaments and
conventions together, including private and closed events. Select an event
name for its settings. Use **Load more** within a section to continue, even
if the previous page emptied as cases settled. Rows can move between sections.
An order, its transfer and the event payout can appear together. Never add
their amounts to estimate a balance.

- **Disputed charges** require the platform operator. Send the order reference
  and event name. The displayed amount is the original order total. If the
  transfer went through, escalate possible recovery of funds. An excluded
  transfer, a successful refund or an external decision cannot clear the
  in-app dispute. Evidence submission, reversals and automated dispute
  closure remain open.
- **Transfers awaiting reconciliation** and **unknown outcomes** require
  investigation even when requeued. Give the operator both the transfer and
  order references. Wait for any active sender to finish. Follow **Payout
  sending and recovery** below to check the group and stamp. Never create
  a replacement or infer absence from a failed lookup. A later refusal
  cannot resolve an earlier uncertain attempt.
- **Failed transfers** may still be retrying automatically. Review the
  event payout and account status. For a definitive refusal, correct the
  cause before retrying. For an uncertain result, follow the reconciliation
  procedure above.
- **Refunds** awaiting confirmation or processing can be checked against
  Stripe. Follow [refund recovery](refund-recovery.md) for ambiguous results
  or failed refunds with a remaining obligation. An unsent pending refund
  belongs to the executor and guard.
- **Blocked or failed payouts** can appear before any transfer exists.
  Let refunds settle and resolve account restrictions in **Payments**.
  Review any uncertain transfers with the operator first. **Retry payout**
  applies to the whole event and can send eligible transfers. It uses the
  same authorization, replay window and lookup rules as event settings.
  A retry starting does not establish settlement. Confirm completion in
  event settings.

The queue reads current records by organization and state. Each section
has an independent cursor. The failed-refund section checks obligations
after paging, so a page of historical failures can have no visible rows.
An empty queue does not certify settlement or authorize deletion. The
[archive checks](organization-archive.md) still apply. After archiving,
management access closes until qualifying late payment work restores the
workspace.

Reset and reseed pre-production databases containing older refund or
transfer records before loading this schema. Both tables now require the
organization ID copied from the order or payout. The queue rechecks the
owning event and related records before returning references.

## Card holds for on-demand events

A paid [On-demand Event](../CONTEXT.md#containers) authorizes the card when a
player joins its Line and captures it when their session starts.
`payments/holds.ts` owns the whole life of a hold. Conventions and events with a
start time charge at Checkout.

Checkout always buys a place in the Line, never a seat in one session, so several
players can pay at once without racing for the last seat. Their place is set when
the webhook confirms the entry. The order moves with the registration into the
session, and back to the Line if the player loses the seat before the start. Both
keep their IDs, so a webhook that arrives after a move still finds its order.

A session takes no payments before it starts. While one is waiting to, neither
its entry fee settings nor the Line's can change, because players and their
orders still move between the two.

- **Taking one.** Each checkout attempt reads whether the event is a Line. If
  so, the order stores `hold: "requested"` and its Checkout Session uses manual
  capture. Changing the event's opening time expires the sessions already open,
  and each session's `holdDay` metadata ties it to that opening time. The
  completion webhook reads the PaymentIntent. If the card is authorized, the
  order becomes `authorized` and `hold: "held"`, and the player joins the Line.
  A hold that can't take a place, or that completes once the Line has closed or
  changed its opening time, is released, never refunded. The order closes as
  `failed`, or goes back to `requires_payment` for an approved player. A
  cancelled PaymentIntent is remembered, so a completion delivered after it
  takes no place. A session starting doesn't close unfinished checkouts,
  because those players are joining the Line.
- **Settling one.** Each hold is settled from current state:

  | The order belongs to                         | The hold is |
  | -------------------------------------------- | ----------- |
  | An open Line                                 | Kept        |
  | A closed Line                                | Released    |
  | A session that hasn't started                | Kept        |
  | A session that started, even if since undone | Captured    |
  | A cancelled session                          | Released    |

  It is also released when the order no longer stands, because the player left,
  missed check-in or was removed. A failed Stripe call retries after a minute,
  doubling to six hours, until Stripe reports the card captured or released.
  Then the order reads `hold: "settled"`. A refused capture is retried too,
  because Stripe cancels the PaymentIntent once the hold runs out.

- **Charging.** Capture makes the order `paid`. If the session was cancelled or
  the seat lost while the capture was on its way, the charge is refunded in
  full with no fee deducted from the organizer.
- **A hold that lapses.** Banks usually keep a hold for seven days, and an
  on-demand event's hours never exceed a day, so this should be rare. Before
  the start the order reads `expired` and the player loses their place or seat.
  After the start the order reads `failed` and the player keeps the seat, even
  if the start has since been undone. The roster shows **Failed**, and the
  organizer collects the entry or removes the player.
- **A dispute that beats the capture's answer** is matched by PaymentIntent. It
  settles the hold, and the order reads `disputed`.
- **Other rules.** The event's opening time can't change while a card is on hold.
  Its last start can.
  Payout and deletion wait until every hold settles.

`paymentsHolds.convex.spec.ts` uses a mocked Stripe gateway. The
[Stripe sandbox suite](../apps/web/e2e/README.md#stripe-sandbox) covers a real
hold, its capture and release, and `payment_intent.canceled` when it lapses.
Before release, run it with a restricted test key, since a full secret key can't
show a missing permission. Give it the live key's permissions plus the extra
ones the suite lists for its runner.

## Architecture

- **Connected accounts** — each organization onboards a Stripe **Accounts v2**
  connected account (`dashboard: "express"`, platform-owned fees and losses,
  recipient configuration requesting only `stripe_balance.stripe_transfers`)
  through Stripe-hosted Account Links from the organization page. "Linking an
  existing Stripe account" via OAuth is a deprecated v1 pattern and
  deliberately unsupported. Capability status is snapshotted on the
  onboarding return route, on manual refresh, and whenever Stripe pushes a
  connected-account event (see Webhooks); money movement never trusts the
  snapshot — the payout re-checks the live capability first. Owners and Admins
  reach their Express Dashboard (balance, upcoming payouts, bank account)
  through single-use login links minted in-app (`createDashboardLink`),
  the access path Stripe prescribes for `dashboard: "express"`.
- **Supported countries: US only.** Accounts v2 requires `identity.country`
  at creation and never lets it change; Checkout and transfers are USD-only.
  `SUPPORTED_STRIPE_COUNTRIES` (`@paper-pairings/shared/payment-fees`) is
  the one list: the first-connect action refuses any other country before
  calling Stripe (a wrongly-countried account could never finish onboarding
  and the organization owns exactly one account), the payments card states
  the limitation and collects an explicit "based in the United States"
  acknowledgement, and the country is stored on
  `organizationStripeAccounts`. Widening the list is the entry point for
  the cross-border payouts item in `TODO.md` §9; charging players in local
  currencies is a separate, larger item there.
- **Charge pattern** — **separate charges and transfers** (hold-and-release).
  Players pay through a Stripe-hosted Checkout Session on the platform
  account, tagged with the order's transfer group (`order:{orderId}`). No
  funds move to the organization at charge time and no application fee is
  set: fees are transfer math. Entry fees transfer when the tournament
  **completes**, so pre-start refunds are plain `refunds.create` and
  cancelling an event never needs clawbacks.
- **Fee economics** — `@paper-pairings/shared/payment-fees`. Before absorbed
  refund fees, the organizer's share is the entry cost per paid seat; the player additionally absorbs
  the platform fee (`PLATFORM_FEE_PERCENT`, default 5% of entry) and a
  grossed-up estimate of Stripe's processing fee (`STRIPE_FEE_PERCENT` /
  `STRIPE_FEE_FIXED_CENTS`, defaults 2.9 / 30). The gross-up guarantees (a
  tested invariant) that the estimated fee on the total never eats into
  entry + platform fee. Each order snapshots its breakdown at creation;
  config changes never reprice open orders. Variance between the estimate
  and Stripe's actual per-charge fee lands on the platform. See
  [processing fee checks](#processing-fee-checks).
- **State model** — payment state lives on order records, never on
  registration status. "Awaiting payment" is a `pending` entry plus a live
  `paymentOrders` row. Seats are taken exclusively by the webhook, which
  re-checks capacity at payment time and auto-refunds in full when the seat
  is gone. Approval-mode paid events charge **after** approval.
  With an [automatic waitlist](invitation-email.md#automatic-waitlist),
  each open order counts against further offers for up to 24 hours.
  It remains outside the confirmed-seat count. Unpaid session expiry
  or failure closes even a post-approval offer on these events. Retries
  do not extend the deadline. The webhook checks both the deadline and
  the registration period before seating. Other events retain the usual
  post-approval retry policy.
- **Refunds** — a player's first pre-deadline cancel refunds in full, with
  the non-returnable processing estimate deducted from the organizer's
  payout; a repeat cancel (derived from refund records per participant)
  refunds the entry cost only; organizer removals always refund in full
  without flagging the player; past the organizer-set `refundDeadline` a
  cancel refunds nothing and the entry flows into the payout. Cancelling the
  tournament refunds everyone, withheld repeat-drop fees included (no payout
  exists, so the platform absorbs the processing fees). Mid-event drops
  never refund.
  For paid tournament seats and badges, the player waits for the order
  and confirms the displayed refund terms. The cancellation checks the
  order ID and outcome again using server time in the same transaction.
  The deadline itself is inclusive. If the order or terms change, the
  player keeps the seat and must review the current terms and confirm again.
  When the client clock is wrong, a refusal for the same purchase returns
  the server’s current refund outcome to display before the next attempt.
  The webhook records the purchase on the confirmed seat (`seatOrderId`).
  Player cancellation settles only that purchase. Reusing a registration
  for a new purchase or free pass leaves previous charges alone.
  Reset pre-production fixtures with existing paid seats before testing
  this version so the webhook can record the purchase when it seats each player.
- **Payout** — completion schedules a sweep: one transfer per paid order
  (`source_transaction` = the order's charge, per-row idempotency keys),
  greedily reduced by the organizer-absorbed refund fees. One payout per
  event: a tournament's fires from `completeTournament`, a convention's from
  the organizer's explicit `completeConvention` (a convention has no rounds
  to derive completion from); the two settle independently even when the
  tournament is a child of the convention. An order disputed after the
  sweep wrote its transfer row is excluded before money moves: by the
  dispute webhook when safe, otherwise by the per-row claim
  (`claimTransferForDispatch`) immediately before the Stripe call.
  A definitive refusal also checks for a mid-call dispute. Whichever
  arrives last, the refusal or the dispute, returns the fee immediately
  if no earlier attempt has an uncertain outcome. Exclusion drops the
  entry from the totals. The next eligible row can absorb the returned
  fee, including a row Stripe definitively refused.
  The persisted amount only decreases, so the row ID and amount identify
  each request. An uncertain transfer retains its amount and key. A
  dispute or pending deduction blocks its replay until reconciliation.
  If Stripe confirms the transfer, any dispute during or after
  dispatch stays on the order and support handles clawback. Blocked
  payouts and failed transfers surface on the event's settings page
  with a retry for Owners and Admins. See **Payout sending and recovery** below.
  The unsettled-refund
  probe the payout sweep and the hard-delete guard share is
  `model/payments.ts` `firstUnsettledRefundStatus`: a `pending` refund
  blocks with "still settling", a `needs_attention` one with a reason
  pointing at the status check.
- **Payout sending and recovery** (`payments/payouts.ts`) — the send
  stage is a chain of bounded actions (`sendTransfers`, one capability
  lookup plus at most `SEND_BATCH` Stripe calls each). Every batch carries
  the payout's `sendEpoch` and is scheduled together with a guard
  (`guardSendBatch`); a batch, guard or retry holding an older epoch
  stands down, so only one chain ever sends. A batch that dies (a crash,
  the action time limit, a failed recording after Stripe accepted the
  transfer) is caught by its guard; a capability lookup that throws is
  recorded by the batch itself. Either way the claimed rows become failed
  attempts with `outcomeUnknown` set and the chain resumes a minute later,
  until `MAX_SEND_INTERRUPTIONS` interruptions in a row block the payout
  with the last diagnostic, which a manual retry accepts.
  When the queue empties, the sender reads up to 512 failed transfers
  in ascending attempt count. It requeues rows below five attempts
  before deciding whether the payout can finish. The sender uses
  `transfer:<row id>:<amount in cents>` as the idempotency key and stamps
  `metadata.payoutTransferId` on its transfer. A row with an unknown outcome
  is replayed under that key only within `TRANSFER_REPLAY_WINDOW_MS` (six
  hours) of its first request, while Stripe is certain to remember the key.
  If the order becomes disputed or a returned fee is pending, a retry can
  only look up the original transfer, even inside the window. The row stays
  lookup-only across retries, even if another row absorbs the fee. Its amount stays fixed until the
  outcome is known. After the window every unknown outcome also requires
  a lookup by transfer group and stamp (`findTransferForRow`). A matching
  transfer settles the row as sent. Any other result
  parks it in `needs_attention` and blocks the payout. A manual retry looks
  a parked row up again; nothing re-creates it. A row whose every request
  was definitively refused (`stripe/errors.ts`) created nothing and may
  still be sent after the window. To clear a parked row the operator
  confirms in Stripe (transfers in the order's `order:<orderId>` group) that
  no transfer exists for it. Only then do they set the row's
  `outcomeUnknown` to false in the Convex dashboard and retry the payout.
  Confirm absence and clear the flag only while the payout is blocked
  or failed. A prior retry may already have requeued that transfer before
  losing account capability. A manual retry requeues failed and parked
  rows, then checks the entire queue in pages of 64. It excludes disputed
  orders whose transfers are confirmed absent and returns their deductions
  before any row can send. Uncertain outcomes keep their amounts and
  reconciliation rules. An interrupted preparation page blocks the payout
  for a fresh retry.
  A transfer that exists without the stamp gets
  `metadata[payoutTransferId]=<row id>` instead, and the retry settles from
  it.
- **Refund execution and recovery** — the full contract and the operator
  runbook are in [refund-recovery.md](./refund-recovery.md). In short: a
  queued refund gets one bounded execution (`payments/refunds.ts`
  `executeRefund`, up to `MAX_REFUND_ATTEMPTS` calls a minute apart under
  one idempotency key, inside a six-hour create window), and a row settles
  `failed` only when Stripe refused the row's very first request
  (`stripe/errors.ts` lists the definitive rejections). Every other dead
  end — retries exhausted, a rejection after an uncertain attempt, an
  execution that died before reporting (caught by the guard mutation
  scheduled beside every execution), the create window closing — parks the
  row in `needs_attention` with its diagnostic and a `refund_stalled` audit
  line. A parked row blocks the payout and the event's deletion and is
  settled only from Stripe's record: the refund webhooks (`refund.created`,
  `refund.updated`, `refund.failed`), or the **Check refund status**
  (`checkRefundStatus`, which looks up the refund stamped with the row on
  the charge and applies its status through the executor's own result
  write; metered per caller, see
  [rate-limiting.md](./rate-limiting.md)). The payout card lists parked and
  processing refunds as two separately paged lists, so every one of them is
  reachable without settling the rows before it. Nothing creates a refund
  outside the original execution; a refund Stripe holds no record of is a
  support case.
- **Webhooks** — two signed endpoints, one per Stripe event format.
  - Snapshot events: `POST <deployment>.convex.site/stripe/events`.
    Fulfillment happens only here; success pages just watch the order
    reactively. Every handler is a single internalMutation, idempotent via
    the processed-event table plus status guards. Handled events:
    `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
    `checkout.session.async_payment_failed`, `checkout.session.expired`,
    `payment_intent.canceled` (a [card hold](#card-holds-for-on-demand-events)
    that lapsed; charges without manual capture are ignored),
    `refund.created`, `refund.updated`, `refund.failed` (executor
    reconciliation; the endpoint must subscribe to all three, because a
    refund that succeeds on creation gets only `refund.created`), and
    `charge.dispute.created` (v1 policy: mark the order disputed and exclude
    it from the payout, including a transfer row already queued for it).
  - Thin events (v2): `POST <deployment>.convex.site/stripe/account-events`,
    a separate event destination with its own signing secret
    (`STRIPE_ACCOUNT_WEBHOOK_SECRET`). Subscribed to
    `v2.core.account[configuration.recipient].capability_status_updated` and
    `v2.core.account[requirements].updated`; the route re-reads the live
    transfers capability and overwrites the organization's snapshot, so the
    payments card and the entry-fee gate stay current without polling. Every
    snapshot write (this route and the manual refresh) is stamped with the
    time its Stripe read began, and the shared model-layer writer drops a
    read older than the stored snapshot, so overlapping syncs cannot commit
    an outdated status over a newer one.
    Idempotent by construction (a snapshot overwrite), so no event
    bookkeeping.
- **Guards** — the entry fee freezes once any order exists; hard deletion
  refuses while any player money is unsettled (cancel to refund, or complete
  to pay out, first).

All Stripe I/O funnels through `convex/stripe/client.ts` (fetch HTTP client +
SubtleCrypto webhook verification — no Node runtime), which is also the mock
seam for the specs. Guests cannot pay (self-serve only); test events cannot
charge. A Guest badge on a paid ticket keeps its price in
`organizerSettledFeeCents` and has no order, refund or payout share
([Guest badges](convention-guests.md)).

## Native tournament Checkout

Keep the web handoff available. Leave both switches unset for normal use.
Even with both switches off, the app shows the existing order's frozen
total when completing payment and disables the web button during withdrawal.
For a separately authorized rehearsal, use a signed development build and
an isolated deployment with a named Stripe sandbox. Set
`EXPO_PUBLIC_NATIVE_ENTRY_CHECKOUT=sandbox` in the build and
`NATIVE_ENTRY_CHECKOUT=sandbox` on that backend only. The server refuses
app returns with non-test keys. Configure the same HTTPS site for
`WEB_APP_ORIGIN` and `EXPO_PUBLIC_WEB_ORIGIN` and verify signed webhook
delivery before testing. Remove the server switch to stop new app attempts.
An already issued session can still complete and needs its webhook.

Use a fresh Metro cache for each build when changing the app switch.
For local offline exports, set a different `TMPDIR` for each run. A cached
transform can retain the previous switch value. Check the compiled Hermes
function `nativeCheckoutEnabled` in each bundle and verify the payment
buttons on both devices before using the sandbox.

The app offers **Pay with Stripe** alongside web payment for direct entry,
approved applications and active payment offers. A claimed seat needs no
Checkout. File required answers with the first entry or application only.
An automatic waitlist requires a payment offer first. The server checks
the current admission and offer deadline again on every attempt. The
sandbox app removes payment actions at the offer deadline, even before
the server closes the offer. After a rewind, Join also hides payment
for an offer from the previous generation while the sweep is pending.
Convention schedule conflicts remain advisory.

Each tap requires a live connection and a matching signed-in player.
Checkout uses a single authenticated HTTP action. If the response is lost,
check the current registration before retrying. The app does not queue a
payment for reconnect. The app requests `returnTo: "app"` and opens the
returned Stripe page in
[Expo WebBrowser](https://docs.expo.dev/versions/v58.0.0/sdk/webbrowser/).
Both provider redirects use the public tournament payment page. Tap
**Return to the app** there, even when the browser is signed out.
The page checks the public event format first. A visible registration-only
roster redirects to its event page before any payment prompt. If the event
is private or missing, a signed-out browser offers generic event sign-in
alongside a valid app link, without disclosing an order or a seat.
The web page can display a well-formed app link even with both switches
off. The switches govern starting Checkout and opening the native status
screen. The link includes only the Public Code, a random attempt ID and an optional
cancellation hint. The ID matches an open browser in memory. It cannot
identify a player, fetch an order or authorize a payment. Web entry and
badge Checkout retain their existing success and cancel URLs.

On a cold return, the app checks the event format before prompting
for payment. Visible standalone rosters open their event details.
Private and missing codes share the same signed-out sign-in prompt.
The app opens one status screen. After a scanned or typed join, Back
returns to the event and then home without reopening the scanner.
Opening an Android Custom Tab does not finish Checkout.
The app resumes the order lookup on Android foreground
after leaving the app, on iOS when Safari closes, or on either platform
after a matching return. If Android split-screen keeps the app active,
close the Custom Tab and tap **Check payment status**. This refreshes the
order without starting another payment. Cold links and foreground
returns wait for account verification. Only the current player's order
can show a retry, including its frozen total and any offer deadline.
Organizer charge fee observations have no effect on that total or on
refund calculations. A pending full player cancellation refund already
sets the repeat cancellation warning. The warning describes the next
cancellation policy without claiming the previous refund arrived.

App returns never sign anyone in, create an order or award a seat.
If you just paid, wait for confirmation. **Retry payment** explicitly
reuses the open order and the usual checks on the previous Stripe session.
A first app filing requires that there is still no open order. The server
also compares the last order the app saw, including a closed order.
If a web checkout starts and is withdrawn before the app request arrives,
the delayed request cannot reopen that entry. Staff enrollment and withdrawal
can happen without an order. The app compares an opaque value derived
from the cancelled registration and its filing version. If Claim left a
cancelled Guest in this event because of a collision elsewhere, only the
matching viewer can receive that comparison in the event preview. It
stays out of return links. Review the current entry before retrying.
Re-entry after cancellation requires fresh registration details.
The new filing can change the admission revision before the app receives
the checkout response. The app opens the browser only if the new order
it observed matches that response. A later admission change, withdrawal
or replacement order cancels the handoff. A retry uses the existing filing
even if its private answers were erased. The app hides retry when the event
fills or closes, badge requirements change, or an offer expires. The order
ID stays in the authenticated response and never enters a redirect. A confirmed
seat without a linked payment, such as a claimed guest seat, appears as
confirmed without claiming a charge.
**Back to event** leaves the order alone. A paid order without a confirmed
seat does not by itself establish a refund. A partial refund does not
identify the portion returned.

The [device checks](pilot-device-checks.md#native-tournament-checkout)
and current-release sandbox evidence are required before enabling this for
players. Live use requires a separate change to the server guard and the
existing payment release review. No switch here authorizes live payments.

## Deployment setup

One-time Stripe dashboard steps (human-only):

1. Complete the platform profile and acknowledge negative-balance liability
   at [dashboard.stripe.com/settings/connect/platform-profile](https://dashboard.stripe.com/settings/connect/platform-profile);
   confirm Accounts v2 access for the account.
2. Create a [restricted key](https://docs.stripe.com/keys/restricted-api-keys)
   with exactly these rows (first column, "this account"; the second
   "connected accounts" column stays None — every call is made on the
   platform account). The Accounts v2 rows are separate from Connect's v1
   "Accounts" row, which does not cover `/v2/core/accounts`
   ([permissions reference](https://docs.stripe.com/keys/permissions-reference)).
   - Accounts v2 → **Accounts v2: Read**, **Recipient Configuration: Write**
     (v2 account create/retrieve and v2 account links)
   - Connect → **Login Links: Write**, **Transfers: Write**
   - Checkout → **Checkout Sessions: Write**
   - Core → **PaymentIntents: Write** (capturing and
     releasing card holds), **Charges and Refunds: Write**
     Give it an [access policy](https://docs.stripe.com/keys#access-policies)
     if the deployment's egress is predictable.
3. Register the snapshot webhook endpoint
   (`https://<prod-deployment>.convex.site/stripe/events`) for the snapshot
   events listed above and note its signing secret.
4. Register a second event destination with **thin events** enabled
   (Workbench → Webhooks → Add destination → Advanced → "Use thin events";
   events from **Your account**) at
   `https://<prod-deployment>.convex.site/stripe/account-events` for the
   two `v2.core.account[…]` events listed above, and note its signing
   secret.

Then set the Convex env vars (see [environment.md](./environment.md)):
`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_ACCOUNT_WEBHOOK_SECRET`,
`WEB_APP_ORIGIN`, and optionally the three fee overrides.

Use a [sandbox](https://docs.stripe.com/sandboxes) per environment (local,
CI, preview) rather than the account's shared test mode: sandboxes isolate
settings, keys, and connected accounts from each other and from live mode.

## Local development

- Use `stripe whoami -p <profile>` to check the sandbox. For Stripe CLI
  1.55.3, run these in separate terminals, substituting your profile and
  deployment. The platform receives both groups of events.

  ```sh
  stripe listen -p <profile> --all-snapshot --events-from @self \
    --forward-to https://<dev-deployment>.convex.site/stripe/events
  stripe listen -p <profile> --events-from @self \
    --events 'v2.core.account[configuration.recipient].capability_status_updated,v2.core.account[requirements].updated' \
    --forward-to https://<dev-deployment>.convex.site/stripe/account-events
  ```

- For CLI forwarding, set `STRIPE_WEBHOOK_SECRET` and
  `STRIPE_ACCOUNT_WEBHOOK_SECRET` on the dev deployment to the signing secret
  from `stripe listen -p <profile> --print-secret`. Dashboard destinations
  each have their own secret. Without the account listener, the status still
  refreshes on onboarding return and manual refresh.
- Run the [opt-in Playwright sandbox suite](../apps/web/e2e/README.md#stripe-sandbox)
  with `pnpm test:e2e:stripe` after onboarding a development organization.
- Pay with [test cards](https://docs.stripe.com/testing) (`4242 4242 4242
4242` succeeds).
- Stripe requires HTTPS for Account Link return/refresh URLs even in test
  mode, so Connect onboarding against a locally served web app needs an
  HTTPS tunnel (or a deployed preview) as `WEB_APP_ORIGIN`.
