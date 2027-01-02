import { test as base, expect } from '@playwright/test'
import { api } from '@paper-pairings/backend/convex/_generated/api.js'
import { signInWithTicket } from '../e2e/clerk-ticket'
import {
  cancelEvent,
  createDraft,
  finishTournament,
  fixtureFeeCents,
  publishEvent,
  state,
} from './events'
import { openSandbox } from './sandbox'
import type { Page } from '@playwright/test'
import type {
  Doc,
  Id,
} from '@paper-pairings/backend/convex/_generated/dataModel'
import type { EventFixture } from './events'
import type { Sandbox } from './sandbox'

const test = base.extend<
  {
    kind: EventFixture['kind']
    event: EventFixture
  },
  { sandbox: Sandbox }
>({
  sandbox: [
    async ({ browserName }, use) => {
      expect(browserName).toBe('chromium')
      await use(await openSandbox())
    },
    { scope: 'worker' },
  ],
  kind: ['direct', { option: true }],
  event: async ({ sandbox, kind }, use) => {
    const draft = await createDraft(sandbox, kind)
    try {
      await use(await publishEvent(sandbox, draft))
    } finally {
      await cancelEvent(sandbox, draft)
    }
  },
})

async function checkout(page: Page, sandbox: Sandbox, event: EventFixture) {
  const { stripe, organize, query } = sandbox
  await signInWithTicket(page, sandbox.playerEmail, {
    firstName: 'Stripe',
    lastName: 'Player',
  })
  await page.goto(event.path)
  if (event.kind === 'approval') {
    await page.getByRole('button', { name: 'Request to register' }).click()
    await expect(
      page.getByText('Registration pending organizer approval'),
    ).toBeVisible()
    const registrationId = await query<Id<'tournamentRegistrations'>>(`
      return (await ctx.db.query("tournamentRegistrations")
        .withIndex("by_tournamentId_and_participantId",q=>q.eq("tournamentId","${event.id}")).unique())._id`)
    await organize(api.tournaments.registrations.approveRegistration, {
      registrationId,
    })
    expect(await state(sandbox, event)).toMatchObject({
      count: 0,
      order: { status: 'requires_payment', purpose: 'post_approval' },
    })
  }
  const name =
    event.kind === 'badge'
      ? 'Get this badge'
      : event.kind === 'approval'
        ? /^Complete payment/
        : event.kind === 'onDemand'
          ? /^Join the line — /
          : /^Register — /
  await page.getByRole('button', { name }).click()
  await page.waitForURL(
    /^https:\/\/checkout\.stripe\.com\/[cg]\/pay\/cs_test_/,
    {
      waitUntil: 'commit',
      timeout: 30_000,
    },
  )
  const { order, registration, count } = await state(sandbox, event)
  expect(count).toBe(0)
  expect(registration.entryStatus).toBe('pending')
  expect(order.status).toBe('awaiting_payment')
  expect(order.amountBreakdown.entryFeeCents).toBe(fixtureFeeCents)
  const sessionId = order.stripeCheckoutSessionId!
  expect(new URL(page.url()).pathname.split('/').at(-1)).toBe(sessionId)
  const session = await stripe.checkout.sessions.retrieve(sessionId)
  expect(session).toMatchObject({
    livemode: false,
    status: 'open',
    payment_status: 'unpaid',
    currency: 'usd',
    client_reference_id: order._id,
    metadata: { orderId: order._id },
    amount_total: order.amountBreakdown.totalCents,
    success_url: `${sandbox.origin}${event.path}/payment?session_id={CHECKOUT_SESSION_ID}`,
  })
  return sessionId
}

async function submitCard(page: Page, email: string, decline = false) {
  const card = decline ? '4000000000000002' : '4242424242424242'
  if (process.env.STRIPE_E2E_MANUAL === '1') {
    console.log(
      `Enter sandbox card ${card}, a future expiry, and any CVC. Submit payment.`,
    )
    return
  }
  const form = await checkoutForm(page)
  await form.getByRole('textbox', { name: /email/i }).fill(email)
  const method = form.getByRole('button', { name: 'Card', exact: true })
  if (await method.isVisible()) await method.click()
  await form.getByRole('textbox', { name: /card number/i }).fill(card)
  await form.getByRole('textbox', { name: /expir|MM \/ YY/i }).fill('1235')
  await form.getByRole('textbox', { name: /security code|CVC/i }).fill('123')
  const billingName = form.getByRole('textbox', { name: /name/i }).first()
  if (await billingName.isVisible()) await billingName.fill('Stripe Player')
  const country = form.getByRole('combobox', {
    name: /^country( or region)?$/i,
  })
  if (await country.isVisible()) await country.selectOption('US')
  const zip = form.getByRole('textbox', { name: /zip|postal/i })
  if (await zip.isVisible()) await zip.fill('10001')
  // Link appears once the email lookup returns, sometimes after every field is
  // filled, and then requires a phone number. Give it time, then opt out and
  // submit by keyboard as the phone section collapses.
  const save = form.getByRole('checkbox', { name: /save my information/i })
  const offered = await save.waitFor({ timeout: 5_000 }).then(
    () => true,
    () => false,
  )
  if (offered) {
    // A click can miss while the section is still sliding in.
    await expect(async () => {
      await save.uncheck({ timeout: 2_000 })
      await expect(
        form.getByRole('textbox', { name: /mobile number/i }),
      ).toBeHidden({ timeout: 2_000 })
    }).toPass({ timeout: 20_000 })
  }
  const submit = form.getByRole('button', { name: 'Pay', exact: true })
  await expect(submit).toBeEnabled()
  await submit.press('Enter')
}

async function checkoutForm(page: Page) {
  const find = async () => {
    for (const frame of page.frames()) {
      if (await frame.getByRole('textbox', { name: /email/i }).isVisible())
        return frame
    }
    return null
  }
  await expect.poll(async () => Boolean(await find())).toBe(true)
  return (await find())!
}

async function payAtCheckout(
  page: Page,
  sandbox: Sandbox,
  event: EventFixture,
) {
  const id = await checkout(page, sandbox, event)
  const path = `${event.path}/payment?session_id=${id}`
  // Keep the local Clerk session when Convex points to a tunnel. Only the
  // exact success redirect is routed back to this test's Vite instance.
  const local = new URL(path, test.info().project.use.baseURL).href
  const target = sandbox.origin + path
  if (target !== local)
    await page.route(
      (url) => url.href === target,
      (route) => route.fulfill({ status: 302, headers: { location: local } }),
    )
  await submitCard(page, sandbox.playerEmail)
  await page.waitForURL(local, {
    timeout: process.env.STRIPE_E2E_MANUAL === '1' ? 150_000 : 35_000,
  })
  return id
}

async function pay(page: Page, sandbox: Sandbox, event: EventFixture) {
  const id = await payAtCheckout(page, sandbox, event)
  await expect(
    page.getByText(
      /Payment received and your (seat|convention badge) is confirmed/,
    ),
  ).toBeVisible()
  const session = await sandbox.stripe.checkout.sessions.retrieve(id, {
    expand: ['payment_intent'],
  })
  expect(session.payment_status).toBe('paid')
  const intent = session.payment_intent
  if (
    !intent ||
    typeof intent === 'string' ||
    typeof intent.latest_charge !== 'string'
  )
    throw new Error('Missing Stripe charge')
  const paid = await state(sandbox, event)
  expect(paid).toMatchObject({
    count: 1,
    order: {
      status: 'paid',
      stripeCheckoutSessionId: id,
      stripePaymentIntentId: intent.id,
      stripeChargeId: intent.latest_charge,
    },
    registration: { entryStatus: 'confirmed', seatOrderId: paid.order._id },
  })
  expect(intent.amount_received).toBe(paid.order.amountBreakdown.totalCents)
  return paid
}

test('hosted payment confirms exactly one tournament seat', async ({
  page,
  sandbox,
  event,
}) => {
  await pay(page, sandbox, event)
  await page.goto(event.path)
  await expect(page.getByText("You're registered")).toBeVisible()
})

test('a declined card leaves an unpaid order and no seat', async ({
  page,
  sandbox,
  event,
}) => {
  const id = await checkout(page, sandbox, event)
  await submitCard(page, sandbox.playerEmail, true)
  await expect(
    (await checkoutForm(page)).getByText(/your card was declined/i).first(),
  ).toBeVisible({
    timeout: process.env.STRIPE_E2E_MANUAL === '1' ? 150_000 : 35_000,
  })
  expect(await sandbox.stripe.checkout.sessions.retrieve(id)).toMatchObject({
    payment_status: 'unpaid',
    status: 'open',
  })
  expect(await state(sandbox, event)).toMatchObject({
    count: 0,
    registration: { entryStatus: 'pending' },
    order: { status: 'awaiting_payment' },
  })
})

test('abandoned Checkout expires and withdraws the entry', async ({
  page,
  sandbox,
  event,
}) => {
  const id = await checkout(page, sandbox, event)
  await page.goto(event.path)
  await sandbox.stripe.checkout.sessions.expire(id)
  await expect
    .poll(() => state(sandbox, event))
    .toMatchObject({
      count: 0,
      order: { status: 'expired' },
      registration: { entryStatus: 'cancelled' },
    })
  await expect(page.getByRole('button', { name: /^Register — / })).toBeVisible()
})

test.describe('approval', () => {
  test.use({ kind: 'approval' })
  test('organizer approval requests payment before seating', async ({
    page,
    sandbox,
    event,
  }) => {
    await pay(page, sandbox, event)
  })
})

test.describe('convention', () => {
  test.use({ kind: 'badge' })
  test('a paid pass issues the chosen badge', async ({
    page,
    sandbox,
    event,
  }) => {
    const paid = await pay(page, sandbox, event)
    expect(paid.registration).toMatchObject({
      ticketTypeId: event.ticketTypeId,
    })
    expect(paid.order.ticketTypeId).toBe(event.ticketTypeId)
  })
})

test('player cancellation refunds the entire charge', async ({
  page,
  sandbox,
  event,
}) => {
  const { order } = await pay(page, sandbox, event)
  await page.goto(event.path)
  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('button', { name: 'Cancel registration' }).click()
  await expect
    .poll(() => state(sandbox, event))
    .toMatchObject({
      count: 0,
      order: { status: 'refunded' },
      registration: { entryStatus: 'cancelled' },
    })
  const refunds = await sandbox.stripe.refunds.list({
    charge: order.stripeChargeId!,
  })
  expect(refunds.data).toHaveLength(1)
  expect(refunds.data[0]).toMatchObject({
    status: 'succeeded',
    amount: order.amountBreakdown.totalCents,
  })
})

test('completion transfers the entry fee to the connected account once', async ({
  page,
  sandbox,
  event,
}) => {
  if (event.kind === 'badge') throw new Error('Expected tournament')
  const { order } = await pay(page, sandbox, event)
  await finishTournament(sandbox, event.id)
  const { entryFeeCents, platformFeeCents, processingFeeCents, totalCents } =
    order.amountBreakdown
  await expect
    .poll(() =>
      sandbox.organize(api.payments.payouts.getTournamentPayout, {
        tournamentId: event.id,
      }),
    )
    .toMatchObject({
      status: 'completed',
      netCents: entryFeeCents,
      absorbedFeeCents: 0,
    })
  const transfers = await sandbox.stripe.transfers.list({
    transfer_group: 'order:' + order._id,
  })
  expect(transfers.data).toHaveLength(1)
  expect(transfers.data[0]).toMatchObject({
    destination: sandbox.recipient,
    source_transaction: order.stripeChargeId,
    amount: entryFeeCents,
    currency: 'usd',
  })
  expect(totalCents - transfers.data[0].amount).toBe(
    platformFeeCents + processingFeeCents,
  )
})

test('replaying the same signed completion leaves one seat and one charge', async ({
  page,
  sandbox,
  event,
}) => {
  const { order } = await pay(page, sandbox, event)
  const { stripe } = sandbox
  const events = await stripe.events.list({
    type: 'checkout.session.completed',
    created: { gte: Math.floor(order._creationTime / 1000) - 60 },
    limit: 100,
  })
  const original = events.data.find(
    (item) =>
      item.type === 'checkout.session.completed' &&
      item.data.object.id === order.stripeCheckoutSessionId,
  )
  if (!original || original.livemode)
    throw new Error('Sandbox completion event not found')
  const deliveries = () =>
    sandbox.query<number>(`return (await ctx.db.query("stripeWebhookEvents")
    .withIndex("by_stripeEventId",q=>q.eq("stripeEventId",${JSON.stringify(original.id)})).take(2)).length`)
  expect(await deliveries()).toBe(1)
  const payload = JSON.stringify(original)
  const signature = stripe.webhooks.generateTestHeaderString({
    payload,
    secret: await sandbox.env('STRIPE_WEBHOOK_SECRET'),
  })
  const response = await fetch(sandbox.site + '/stripe/events', {
    method: 'POST',
    headers: {
      'Stripe-Signature': signature,
      'Content-Type': 'application/json',
    },
    body: payload,
    redirect: 'error',
  })
  expect(response.status).toBe(200)
  expect(await deliveries()).toBe(1)
  expect(await state(sandbox, event)).toMatchObject({
    count: 1,
    order,
    registration: { seatOrderId: order._id, entryStatus: 'confirmed' },
  })
  const charges = await stripe.charges.list({
    payment_intent: order.stripePaymentIntentId!,
  })
  expect(charges.data).toHaveLength(1)
  expect(charges.data[0].id).toBe(order.stripeChargeId)
})

test.describe('card hold', () => {
  test.use({ kind: 'onDemand' })
  // The whole file makes more checkouts than one full rate limit allows.
  test.beforeAll(async ({ sandbox }) => {
    await sandbox.prepare()
  })

  async function hold(page: Page, sandbox: Sandbox, event: EventFixture) {
    if (event.kind === 'badge') throw new Error('Expected tournament')
    await payAtCheckout(page, sandbox, event)
    await expect(page.getByText('You’re in line!')).toBeVisible()
    await expect(
      page.getByText('Your card is on hold, not charged.', { exact: false }),
    ).toBeVisible()
    const held = await state(sandbox, event)
    expect(held).toMatchObject({
      count: 1,
      lifecycle: 'upcoming',
      order: {
        tournamentId: event.id,
        status: 'authorized',
        hold: 'held',
      },
      registration: { entryStatus: 'confirmed' },
    })
    const id = held.order.stripePaymentIntentId!
    expect(await sandbox.stripe.paymentIntents.retrieve(id)).toMatchObject({
      status: 'requires_capture',
      capture_method: 'manual',
      amount_capturable: held.order.amountBreakdown.totalCents,
      amount_received: 0,
    })
    return { id, tournamentId: event.id, order: held.order }
  }

  // A guest is fee-exempt, and makes enough players for a session.
  async function seat(
    page: Page,
    sandbox: Sandbox,
    tournamentId: Id<'tournaments'>,
  ) {
    await sandbox.organize(api.tournaments.registrations.addGuest, {
      tournamentId,
      displayName: 'E2E Guest',
    })
    // The payment page they were left on shows the seat.
    await expect(page.getByRole('region', { name: 'Your seat' })).toContainText(
      'You have a seat in',
    )
  }

  test('the card is charged once their session starts', async ({
    page,
    sandbox,
    event,
  }) => {
    const { id, tournamentId, order } = await hold(page, sandbox, event)
    await seat(page, sandbox, tournamentId)
    // The order moved with them, and is still only held.
    const seated = await state(sandbox, event)
    expect(seated).toMatchObject({
      count: 2,
      lifecycle: 'upcoming',
      order: { _id: order._id, status: 'authorized', hold: 'held' },
    })
    const session = seated.order.tournamentId!
    expect(session).not.toBe(tournamentId)

    await page
      .getByRole('region', { name: 'Your seat' })
      .getByRole('button', { name: 'Check in' })
      .click()
    const guest = await sandbox.query<Doc<'tournamentRegistrations'>>(`
      return (await ctx.db.query("tournamentRegistrations")
        .withIndex("by_tournamentId_and_participantId",q=>q.eq("tournamentId","${session}")).take(5))
        .find(row=>row._id!=="${seated.registration._id}")`)
    await sandbox.organize(api.tournaments.registrations.setAttendance, {
      tournamentId: session,
      registrationId: guest._id,
      expectedRevision: guest.attendanceRevision ?? 0,
      decision: { kind: 'checked_in' },
    })
    await expect
      .poll(() => state(sandbox, event))
      .toMatchObject({
        count: 2,
        lifecycle: 'in_progress',
        order: { status: 'paid', hold: 'settled' },
      })
    const { stripeChargeId } = (await state(sandbox, event)).order
    expect(stripeChargeId).toMatch(/^ch_/)
    expect(await sandbox.stripe.paymentIntents.retrieve(id)).toMatchObject({
      status: 'succeeded',
      latest_charge: stripeChargeId,
      amount_received: order.amountBreakdown.totalCents,
    })
  })

  test('missing check-in releases the card without a charge', async ({
    page,
    sandbox,
    event,
  }) => {
    if (event.kind === 'badge') throw new Error('Expected tournament')
    await sandbox.organize(api.tournaments.lifecycle.updateTournamentSetup, {
      tournamentId: event.id,
      checkInMinutes: 1,
    })
    const { id, tournamentId } = await hold(page, sandbox, event)
    await seat(page, sandbox, tournamentId)
    await expect
      .poll(() => state(sandbox, event), { timeout: 100_000 })
      .toMatchObject({
        order: { status: 'canceled', hold: 'settled' },
        registration: { entryStatus: 'cancelled' },
      })
    expect(await sandbox.stripe.paymentIntents.retrieve(id)).toMatchObject({
      status: 'canceled',
      amount_received: 0,
    })
  })

  test('leaving the line releases the card without a charge', async ({
    page,
    sandbox,
    event,
  }) => {
    const { id } = await hold(page, sandbox, event)
    await page.goto(event.path)
    page.once('dialog', (dialog) => dialog.accept())
    await page.getByRole('button', { name: 'Leave the line' }).click()
    await expect
      .poll(() => state(sandbox, event))
      .toMatchObject({
        count: 0,
        order: { status: 'canceled', hold: 'settled' },
        registration: { entryStatus: 'cancelled' },
      })
    expect(await sandbox.stripe.paymentIntents.retrieve(id)).toMatchObject({
      status: 'canceled',
      amount_received: 0,
    })
  })

  test('a hold that lapses gives up the place', async ({
    page,
    sandbox,
    event,
  }) => {
    const { id } = await hold(page, sandbox, event)
    // As when the bank drops it: Stripe cancels the payment on its own, and
    // only payment_intent.canceled tells the app.
    await sandbox.stripe.paymentIntents.cancel(id)
    await expect
      .poll(() => state(sandbox, event))
      .toMatchObject({
        count: 0,
        order: { status: 'expired', hold: 'settled' },
        registration: { entryStatus: 'cancelled' },
      })
  })
})
