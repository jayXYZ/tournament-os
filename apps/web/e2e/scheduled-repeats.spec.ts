import { expect, test } from '@playwright/test'
import { signInWithTicket } from './clerk-ticket'
import {
  advanceButton,
  createTestTournament,
  ensureOrganization,
} from './helpers'
import type { Browser, Page } from '@playwright/test'

// A scheduled event repeated at set times (CONTEXT.md "Series"): the organizer
// adds start times, publishing one session publishes them all, and players
// choose a session from one page. The rules behind each step are pinned by the
// backend specs; this covers the browser path.
const PLAYER_EMAIL = 'e2e-repeats@example.com'

// The player's Clerk sign-in happens inside the test.
test.use({ trace: 'off' })

test('an organizer repeats an event and a player picks one session', async ({
  page,
  browser,
}) => {
  await page.goto('/admin')
  await ensureOrganization(page)
  const name = `E2E Repeats ${Date.now()}`
  const managerUrl = await createTestTournament(page, {
    name,
    playerCount: 8,
    roundCount: 2,
  })

  // -- Two more start times, the second offered at the same gap ------------
  await page.goto(`${managerUrl}/settings`)
  const start = await page.getByLabel('Start date').inputValue()
  const day = start.slice(0, 10)
  const dialog = page.getByRole('dialog', { name: 'Add start times' })
  await page.getByRole('button', { name: 'Add start times' }).click()

  // A time another session already has is refused, and nothing is added.
  await dialog.getByLabel('Start time 1', { exact: true }).fill(start)
  await dialog.getByRole('button', { name: 'Add session' }).click()
  await expect(
    page.getByText("Two sessions can't start at the same time."),
  ).toBeVisible()

  await dialog.getByLabel('Start time 1', { exact: true }).fill(`${day}T20:00`)
  await dialog.getByRole('button', { name: 'Another time' }).click()
  await expect(dialog.getByLabel('Start time 2', { exact: true })).toHaveValue(
    `${day}T22:00`,
  )
  await dialog.getByRole('button', { name: 'Add 2 sessions' }).click()
  await expect(page.getByText('2 sessions added.')).toBeVisible()
  await expect(dialog).toBeHidden()

  const sessions = page
    .getByRole('listitem')
    .filter({ has: page.getByText(/ of 8 players$/) })
  await expect(sessions).toHaveCount(3)
  await expect(sessions.first()).toContainText('This session')

  // -- Publishing one publishes all three ----------------------------------
  await advanceButton(page, 'Publish').click()
  const confirm = page.getByRole('alertdialog', {
    name: `Publish 3 sessions of ${name}?`,
  })
  await confirm.getByRole('button', { name: 'Publish', exact: true }).click()
  await expect(page.getByText('3 sessions published.')).toBeVisible()
  const seriesPath = await page
    .getByRole('link', { name: 'one page' })
    .getAttribute('href')
  expect(seriesPath).toMatch(/^\/series\//)

  // -- A signed-out visitor sees one row, and the timetable behind it --------
  const visitor = await signedOutPage(browser, page)
  await visitor.goto('/')
  await loadAllEvents(visitor)
  const row = visitor.getByRole('row').filter({ hasText: name })
  await expect(row).toHaveCount(1)
  // The server renders the list, so a first click can come before hydration.
  await expect(async () => {
    if ((await row.count()) === 1)
      await row.getByRole('button', { name: `Expand ${name} sessions` }).click()
    await expect(row).toHaveCount(4, { timeout: 1000 })
  }).toPass()

  await visitor.goto(seriesPath!)
  const seats = visitor.getByRole('listitem').getByText(/^\d of 8 players/)
  await expect(seats).toHaveText(Array(3).fill('0 of 8 players'))

  // -- A player enters the second session, and only that one ---------------
  const player = await signedOutPage(browser, page)
  await signInWithTicket(player, PLAYER_EMAIL, {
    firstName: 'E2E',
    lastName: 'Repeats',
  })
  await player.goto(seriesPath!)
  await player.getByRole('link', { name: new RegExp(`${name} #2`) }).click()
  await player.getByRole('button', { name: 'Register for this event' }).click()
  await expect(
    player.getByText("You're registered. See you at the event!"),
  ).toBeVisible()
  await player.goto(seriesPath!)
  await expect(
    player.getByRole('heading', { name: 'Your sessions' }),
  ).toBeVisible()

  // The visitor's open page follows without a reload.
  await expect(seats).toHaveText([
    '0 of 8 players',
    '1 of 8 players',
    '0 of 8 players',
  ])
  await visitor.context().close()
  await player.context().close()
})

// Earlier runs leave events that can fill the schedule's first page.
async function loadAllEvents(page: Page) {
  await expect(
    page.getByRole('link', { name: /^View (details|sessions)$/ }).first(),
  ).toBeVisible()
  const more = page.getByRole('button', { name: 'Load more events' })
  // Rows can show before the button does. The note stays until all have loaded.
  const partial = page.getByText('Only loaded events are sorted.')
  await expect(async () => {
    if (await more.isVisible()) await more.click({ timeout: 2_000 })
    await expect(partial).toBeHidden({ timeout: 1_000 })
  }).toPass({ timeout: 60_000 })
}

async function signedOutPage(browser: Browser, page: Page) {
  const context = await browser.newContext({
    baseURL: new URL(page.url()).origin,
    storageState: { cookies: [], origins: [] },
  })
  return await context.newPage()
}
