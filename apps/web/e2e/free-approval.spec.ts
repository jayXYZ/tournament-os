import { test as base, expect } from '@playwright/test'
import { signInWithTicket } from './clerk-ticket'
import { openDevPage } from './dev-deployment'
import {
  ORGANIZATION_NAME,
  clickMenuItem,
  createTestTournament,
  ensureOrganization,
} from './helpers'
import type { BrowserContext, Page } from '@playwright/test'

// Stay in the same app session. A full navigation repeats the organizer's
// rate-limited sign-in mutation on every tab change.
function section(page: Page, name: string) {
  return page
    .getByRole('navigation', { name: 'Tournament sections' })
    .getByRole('link', { name, exact: true })
}

const test = base.extend<{
  manager: string
  applicant: (firstName: string) => ReturnType<typeof openApplicant>
}>({
  manager: async ({ page }, use, testInfo) => {
    await openDevPage(page, '/admin')
    await ensureOrganization(page)
    await expect(
      page.getByRole('button', { name: ORGANIZATION_NAME }),
    ).toBeVisible()
    const manager = await createTestTournament(page, {
      name: `E2E Free Approval ${Date.now()}`,
      playerCount: 2,
      roundCount: 1,
    })
    await use(manager)

    const settings = `${manager}/settings`
    if (testInfo.status === 'passed') {
      await section(page, 'Settings').click()
    } else {
      // A failed assertion may have left a modal blocking the tabs.
      await page.goto(settings)
    }
    await expect(page).toHaveURL(settings)
    await page.getByRole('button', { name: 'Cancel event' }).click()
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Cancel event' })
      .click()
    await expect(page.getByText('Tournament cancelled.')).toBeVisible()
  },
  applicant: async ({ browser, page, manager, baseURL }, use) => {
    await section(page, 'Settings').click()
    const approval = page.getByRole('switch', {
      name: 'Require registration approval',
    })
    await approval.check()
    await expect(approval).toBeChecked()
    await page
      .getByRole('button', { name: 'Save settings', exact: true })
      .click()
    await expect(page.getByText('Tournament settings saved.')).toBeVisible()
    await page.getByRole('button', { name: 'Publish', exact: true }).click()
    await page
      .getByRole('alertdialog', { name: /^Publish E2E Free Approval/ })
      .getByRole('button', { name: 'Publish', exact: true })
      .click()
    await expect(page.getByText('Tournament published.')).toBeVisible()
    await section(page, 'Registrations').click()
    const path = `/tournaments/${manager.split('/').at(-1)}`
    const contexts: Array<BrowserContext> = []
    await use(async (firstName) => {
      const context = await browser.newContext({
        baseURL,
        storageState: { cookies: [], origins: [] },
      })
      contexts.push(context)
      return openApplicant(await context.newPage(), page, path, firstName)
    })
    await Promise.all(contexts.map((context) => context.close()))
  },
})

// Traces would capture applicant sign-in tickets passed to page.evaluate.
test.use({ trace: 'off' })

async function openApplicant(
  player: Page,
  organizer: Page,
  path: string,
  firstName: string,
) {
  await signInWithTicket(
    player,
    `e2e-approval-${firstName.toLowerCase()}@example.com`,
    {
      firstName,
      lastName: 'Applicant',
    },
  )
  await player.goto(path)
  const manage = organizer.getByRole('button', {
    name: `Manage ${firstName} Applicant`,
    exact: true,
  })
  const row = organizer.getByRole('row').filter({ has: manage })
  const request = player.getByRole('button', { name: 'Request to register' })
  const withdraw = player.getByRole('button', { name: 'Withdraw registration' })
  const status = (value: string) =>
    expect(row.getByText(value, { exact: true })).toBeVisible()
  async function apply(expectedPending: number) {
    await request.click()
    await expect(
      player.getByText('Registration pending organizer approval'),
    ).toBeVisible()
    await expect(withdraw).toBeEnabled()
    await status('pending')
    await expect(
      organizer.getByLabel(
        new RegExp(`^${expectedPending} registrations? awaiting review$`),
      ),
    ).toBeVisible()
  }
  async function approve() {
    await manage.click()
    await clickMenuItem(organizer, 'Approve registration')
    await status('active')
    await expect(
      organizer.getByLabel(/registrations? awaiting review/),
    ).toHaveCount(0)
    await expect(
      player.getByText("You're registered", { exact: true }),
    ).toBeVisible()
  }
  return { player, manage, request, withdraw, status, apply, approve }
}

test('a free approval takes a seat and waitlist promotion needs a vacancy', async ({
  page,
  applicant,
}) => {
  const waiting = await applicant('Wendy')
  await waiting.apply(1)
  const admitted = await applicant('Avery')
  await admitted.apply(2)

  await waiting.manage.click()
  await clickMenuItem(page, 'Move to waitlist')
  await waiting.status('waitlisted')
  await expect(
    page.getByLabel(/^1 registrations? awaiting review$/),
  ).toBeVisible()
  await expect(waiting.player.getByText("You're on the waitlist")).toBeVisible()
  await expect(waiting.withdraw).toBeEnabled()

  await expect(waiting.player.getByText('0 of 2 registered')).toBeVisible()
  await admitted.approve()
  await expect(waiting.player.getByText('1 of 2 registered')).toBeVisible()

  // Fill only the remaining seat with a generated guest.
  await page.getByRole('button', { name: 'Registration settings' }).click()
  await clickMenuItem(page, 'Generate Test Users')
  await expect(
    page
      .getByRole('row', { name: /Test Player 1/ })
      .getByText('active', { exact: true }),
  ).toBeVisible()
  await expect(waiting.player.getByText('2 of 2 registered')).toBeVisible()
  await waiting.manage.click()
  await expect(
    page.getByRole('menuitem', { name: 'Reject registration' }),
  ).toBeVisible()
  await expect(
    page.getByRole('menuitem', { name: 'Approve registration' }),
  ).toHaveCount(0)
  await page.keyboard.press('Escape')

  await admitted.player
    .getByRole('button', { name: 'Cancel registration' })
    .click()
  await admitted.status('cancelled')
  await expect(admitted.request).toBeEnabled()
  await expect(waiting.player.getByText('1 of 2 registered')).toBeVisible()
  await waiting.status('waitlisted')
  await expect(waiting.player.getByText("You're on the waitlist")).toBeVisible()
  await waiting.approve()
  await expect(admitted.player.getByText('2 of 2 registered')).toBeVisible()
  await expect(
    admitted.player.getByRole('button', { name: 'Tournament is full' }),
  ).toBeDisabled()
  await expect(admitted.request).toHaveCount(0)
  await expect(
    admitted.player.getByRole('button', { name: 'Register for this event' }),
  ).toHaveCount(0)
})

test('only the organizer can reverse a rejected application', async ({
  page,
  applicant,
}) => {
  const declined = await applicant('Riley')
  await declined.apply(1)
  await declined.withdraw.click()
  await declined.status('cancelled')
  await expect(page.getByLabel(/registrations? awaiting review/)).toHaveCount(0)
  await declined.apply(1)
  await declined.manage.click()
  await clickMenuItem(page, 'Reject registration')
  const dialog = page.getByRole('alertdialog', {
    name: 'Reject Riley Applicant?',
  })
  await expect(
    dialog.getByText(/Their application will be declined/),
  ).toBeVisible()
  await dialog.getByRole('button', { name: 'Reject registration' }).click()
  await declined.status('rejected')
  await expect(page.getByLabel(/registrations? awaiting review/)).toHaveCount(0)
  const notice = declined.player.getByText('Your registration was declined')
  await expect(notice).toBeVisible()
  await declined.player.reload()
  await expect(notice).toBeVisible()
  await expect(declined.player.getByText('0 of 2 registered')).toBeVisible()
  await expect(declined.request).toHaveCount(0)
  await expect(
    declined.player.getByRole('button', { name: 'Register for this event' }),
  ).toHaveCount(0)
  await expect(declined.withdraw).toHaveCount(0)
  await declined.approve()
  await expect(declined.player.getByText('1 of 2 registered')).toBeVisible()
})
