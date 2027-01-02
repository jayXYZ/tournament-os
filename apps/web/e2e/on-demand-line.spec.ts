import { expect, test } from '@playwright/test'
import { signInWithTicket } from './clerk-ticket'
import { ensureOrganization, publishEvent } from './helpers'
import type { Browser, Page } from '@playwright/test'

// An on-demand event's line (CONTEXT.md "On-demand Event"): players join it,
// get seats in a session, and check in. A no-show's seat goes to the next
// player, and someone who drops can join again while their session plays. The
// rules are pinned by the backend specs; this covers the browser path.

// The players' Clerk sign-ins happen inside the test.
test.use({ trace: 'off', actionTimeout: 15_000 })

test.setTimeout(150_000)

test('players join a line, check in, and replace a no-show', async ({
  page,
  browser,
}) => {
  await page.goto('/admin')
  await ensureOrganization(page)
  const name = `E2E Line ${Date.now()}`
  await page.getByRole('link', { name: 'Create new tournament' }).click()
  await page.waitForURL('**/admin/tournaments/new')
  const form = page.locator('form')
  await form.getByRole('tab', { name: 'Advanced' }).click()
  await form.getByRole('textbox', { name: 'Name' }).fill(name)
  await form.getByLabel('On demand').check()
  await form.getByLabel('Day', { exact: true }).fill(today())
  await form.getByLabel('Opens').fill('00:00')
  await form.getByLabel('Last start').fill('23:59')
  await form.getByLabel('Players per session').fill('2')
  await form.getByLabel('Keep running').check()
  await form.getByLabel('Mark as test event').check()
  await form.getByLabel('Total rounds').fill('1')
  await form.getByRole('button', { name: 'Create', exact: true }).click()
  await page.waitForURL(/\/admin\/?$/)
  await page
    .getByRole('row', { name: new RegExp(name) })
    .getByRole('link', { name: 'Manage' })
    .click()
  await expect(page).toHaveURL(/\/settings$/)
  const manager = new URL(page.url()).pathname.replace(/\/settings$/, '')
  // Off for a test event, whose generated players can't check themselves in.
  await page.goto(`${manager}/registrations`)
  await page.getByRole('button', { name: 'Enable check-in' }).click()
  await expect(
    page.getByRole('button', { name: 'Turn off check-in' }),
  ).toBeVisible()
  await page.goto(`${manager}/settings`)
  const minutes = page.getByLabel('Minutes to check in')
  await expect(minutes).toHaveValue('5')
  await minutes.fill('1')
  await page.getByRole('button', { name: 'Save settings' }).click()
  await expect(page.getByText(/settings (saved|updated)/i)).toBeVisible()
  await publishEvent(page)
  await page.goto(`${manager}/registrations`)
  await expect(
    page.getByText('0 of 2 players for the next session'),
  ).toBeVisible()

  const path = manager.replace('/admin', '')
  const [ann, bo, cy] = await Promise.all(
    ['Ann', 'Bo', 'Cy'].map((first) => player(browser, page, first)),
  )
  const join = (who: Page) =>
    who.getByRole('button', { name: 'Join the line', exact: true })
  const seat = (who: Page) => who.getByRole('region', { name: 'Your seat' })
  for (const who of [ann, bo, cy]) await who.goto(path)

  // -- Joining -------------------------------------------------------------
  await join(ann).click()
  await expect(ann.getByText('You’re next in line.')).toBeVisible()
  await expect(
    bo.getByText('1 of 2 players for the next session'),
  ).toBeVisible()

  // Ann is elsewhere on the site when the session is created.
  await ann.goto('/settings')
  await join(bo).click()
  await expect(seat(bo)).toContainText(`You have a seat in ${name} #1`)
  await join(cy).click()
  await expect(cy.getByText('You’re next in line.')).toBeVisible()

  // -- Ann checks in from the alert, and Bo never does ------------------------
  const alert = ann.locator('[data-sonner-toast][data-removed=false]').filter({
    hasText: `You have a seat in ${name} #1`,
  })
  // Strict mode mounts it twice in development, so wait for the first to go.
  await expect(alert).toHaveCount(1)
  await alert.getByRole('button', { name: 'Check in' }).click()
  await expect(seat(ann)).toContainText('You’re checked in.')
  await expect(seat(ann)).toContainText('Waiting for 1 more player.')
  await page.getByRole('link', { name: new RegExp(`${name} #1`) }).click()
  await expect(page.getByText(/left to check in/)).toBeVisible()

  await expect(seat(cy)).toContainText(`You have a seat in ${name} #1`, {
    timeout: 75_000,
  })
  await expect(join(bo)).toBeVisible()
  await seat(cy).getByRole('button', { name: 'Check in' }).click()
  await expect(
    seat(cy).getByRole('link', { name: 'Open my player view' }),
  ).toBeVisible()

  // -- Playing again -------------------------------------------------------
  await join(bo).click()
  await expect(bo.getByText('You’re next in line.')).toBeVisible()
  await seat(cy).getByRole('link', { name: 'Open my player view' }).click()
  // By keyboard, since the dev tools button covers this corner.
  await cy.getByRole('button', { name: 'More', exact: true }).press('Enter')
  await cy.getByRole('button', { name: 'Drop from tournament' }).click()
  await cy
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Drop', exact: true })
    .click()
  await expect(cy.getByRole('alertdialog')).toBeHidden()
  await cy.getByRole('button', { name: 'Match', exact: true }).press('Enter')
  await cy.getByRole('link', { name: 'Find another session' }).click()
  await cy.waitForURL('**/series/**')
  await join(cy).click()
  await expect(seat(cy)).toContainText(`You have a seat in ${name} #2`)
  await expect(seat(bo)).toContainText(`You have a seat in ${name} #2`)

  // -- The organizer closes the line, and its sessions carry on ------------
  await page.goto(`${manager}/registrations`)
  await expect(
    page.getByRole('link', { name: new RegExp(`${name} #2`) }),
  ).toContainText('Checking in')
  await page.getByRole('button', { name: 'Close line' }).click()
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Close line' })
    .click()
  await expect(page.getByText('The line is closed')).toBeVisible()
  await expect(seat(bo)).toBeVisible()
  for (const who of [ann, bo, cy]) await who.context().close()
})

const today = () => {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

async function player(browser: Browser, page: Page, firstName: string) {
  const context = await browser.newContext({
    baseURL: new URL(page.url()).origin,
    storageState: { cookies: [], origins: [] },
    viewport: { width: 390, height: 844 },
  })
  const own = await context.newPage()
  await signInWithTicket(
    own,
    `e2e-line-${firstName.toLowerCase()}@example.com`,
    {
      firstName,
      lastName: 'Line',
    },
  )
  return own
}
