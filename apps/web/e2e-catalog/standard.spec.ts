import { expect, test } from '@playwright/test'
import { signInWithTicket } from '../e2e/clerk-ticket'
import { devDeployment, openDevPage } from '../e2e/dev-deployment'
import {
  ORGANIZATION_NAME,
  createTestTournament,
  ensureOrganization,
} from '../e2e/helpers'
import type { Page } from '@playwright/test'

async function paste(page: Page, text: string, replace = true) {
  await page.getByRole('button', { name: 'Paste list' }).click()
  await page.getByLabel('Paste list').fill(text)
  if (replace) {
    page.once('dialog', async (dialog) => {
      if (dialog.message().startsWith('Replace both boards'))
        await dialog.accept()
      else await dialog.dismiss()
    })
  }
  await page.getByRole('button', { name: 'Replace draft' }).click()
}

test('Standard refuses an illegal draft and preserves the player submission after staff correction', async ({
  page: owner,
  browser,
  baseURL,
}) => {
  const dev = devDeployment()
  const release = JSON.parse(
    (await dev.cli('run', 'cardCatalog:latest')) || 'null',
  )
  // Match decklist-coverage.reviewAfter. Its transitive JSON import cannot
  // be loaded by Playwright's Node ESM runner without an import attribute.
  const reviewAfter = 9 * 24 * 60 * 60 * 1000
  const now = Date.now()
  if (
    !release?.contentHash ||
    release.delayed ||
    !Number.isFinite(release.updatedAt) ||
    now < release.updatedAt ||
    now - release.updatedAt >= reviewAfter
  )
    throw new Error(
      'Expected a current development catalog before creating a test event',
    )

  await signInWithTicket(owner, 'e2e-organizer@example.com', {
    firstName: 'E2E',
    lastName: 'Organizer',
  })
  await openDevPage(owner, '/admin')
  await ensureOrganization(owner)
  await expect(
    owner.getByRole('button', { name: ORGANIZATION_NAME }),
  ).toBeVisible()
  const player = await browser.newPage({ baseURL })
  await signInWithTicket(player, 'e2e-enrolled-player@example.com', {
    firstName: 'Enrolled',
    lastName: 'Player',
  })
  const name = `E2E Standard ${Date.now()}`
  const manager = await createTestTournament(owner, {
    name,
    playerCount: 4,
    roundCount: 1,
    collectDecklists: true,
  })
  const code = manager.split('/').at(-1)!
  console.log('Standard fixture', code, release.version)
  // Stay in the manager so each tab change does not repeat sign-in writes.
  const sections = owner.getByRole('navigation', {
    name: 'Tournament sections',
  })
  await sections.getByRole('link', { name: 'Settings' }).click()
  await owner.getByLabel('Tournament visibility').click()
  await owner.getByRole('option', { name: /^Unlisted/ }).click()
  await expect(owner.getByText('Visibility set to unlisted.')).toBeVisible()
  await owner.getByRole('button', { name: 'Publish', exact: true }).click()
  await owner
    .getByRole('alertdialog', { name: `Publish ${name}?` })
    .getByRole('button', { name: 'Publish', exact: true })
    .click()
  await expect(owner.getByText('Tournament published.')).toBeVisible()

  await openDevPage(player, `/tournaments/${code}`)
  await player.getByRole('button', { name: 'Register for this event' }).click()
  await expect(
    player.getByRole('button', { name: 'Cancel registration' }),
  ).toBeVisible()
  await openDevPage(player, `/tournaments/${code}/decklist`)
  await expect(
    player.getByText(/standard · Format legality enforced/i),
  ).toBeVisible()
  await paste(player, '59 Island\n1 E2E Unknown Card', false)
  await expect(
    player.getByText(/Could not verify E2E Unknown Card/),
  ).toBeVisible()
  await expect(player.getByText('Draft · Unable to verify')).toBeVisible()

  await paste(player, '59 Island\n1 Black Lotus')
  await expect(
    player.getByText(/Black Lotus.*outside this format/),
  ).toBeVisible()
  await expect(player.getByText('Draft · Illegal')).toBeVisible()
  const submit = player.getByRole('button', { name: 'Submit decklist' })
  await submit.click()
  await expect(
    player.getByText(/Submission blocked.*Your draft is still here/),
  ).toBeVisible()
  await expect(
    player.getByRole('button', { name: 'Add one Black Lotus' }),
  ).toBeVisible()

  await paste(player, '60 Island')
  await expect(player.getByText('Draft · Legal')).toBeVisible()
  await submit.click()
  await expect(player.getByText('On file · Legal')).toBeVisible()
  await sections.getByRole('link', { name: 'Registrations' }).click()
  await owner.getByRole('button', { name: /^View decklist/ }).click()
  const review = owner.getByRole('dialog', { name: /^Decklist/ })
  await expect(
    review.getByText('Revision 1 at save · standard · legal · enforced'),
  ).toBeVisible()
  await review.getByRole('tab', { name: /Sideboard · 0/ }).click()
  const add = review.getByLabel('Add cards to sideboard')
  // Suggestions come from the downloaded catalog, never from Scryfall.
  const scryfall: Array<string> = []
  owner.on('request', (request) => {
    const { hostname } = new URL(request.url())
    if (hostname === 'scryfall.com' || hostname.endsWith('.scryfall.com'))
      scryfall.push(request.url())
  })
  // Typed text is offered as it is, so the capital proves it was found.
  await add.fill('forest')
  await expect(review.getByRole('option').first()).toHaveText('Forest')
  await add.press('Enter')
  await expect(
    review.getByRole('button', { name: 'Add one Forest' }),
  ).toBeVisible()
  expect(scryfall).toEqual([])
  await expect(
    review.getByRole('button', { name: 'Save correction' }),
  ).toBeDisabled()
  await review
    .getByLabel('Reason for correction')
    .fill('Add missing sideboard Forest')
  await review.getByRole('button', { name: 'Save correction' }).click()
  await expect(
    review.getByText('Revision 2 at save · standard · legal · enforced'),
  ).toBeVisible()
  await review.getByText('Player submission before staff corrections').click()
  const original = review.locator('details')
  await expect(
    original.getByText('Revision 1 at save · standard · legal'),
  ).toBeVisible()
  await expect(original).toContainText('60 Island')
  await expect(original).not.toContainText('Forest')
  await expect(
    player.getByText(/Staff corrected the list on file/),
  ).toBeVisible()
  await player.getByRole('tab', { name: /Sideboard · 1/ }).click()
  await expect(
    player.getByRole('button', { name: 'Add one Forest' }),
  ).toBeVisible()
  await expect(player.getByText('On file · Legal')).toBeVisible()
  await player.close()

  const saves = await dev.query(`
    const event = await ctx.db.query('tournaments').withIndex('by_publicCode',
      q => q.eq('publicCode', ${JSON.stringify(code)})).unique();
    if (!event?.isTestEvent || event.name !== ${JSON.stringify(name)})
      throw new Error('Expected the new test event');
    const log = await ctx.db.query('tournamentAuditEvents').withIndex('by_tournamentId',
      q => q.eq('tournamentId', event._id)).take(20);
    if (log.length === 20) throw new Error('Unexpected audit log size');
    return log.filter(row => row.event.type === 'decklist_submitted').map(({actorRole, event}) => [
      actorRole, event.verdict.revision, event.verdict.format, event.verdict.status,
      event.verdict.enforceDecklistLegality, event.verdict.dataVersion,
      event.maindeckCardCount, event.sideboardCardCount, event.correctionReason ?? null
    ]);
  `)
  expect(saves).toEqual([
    ['player', 1, 'standard', 'legal', true, release.version, 60, 0, null],
    [
      'organizer',
      2,
      'standard',
      'legal',
      true,
      release.version,
      60,
      1,
      'Add missing sideboard Forest',
    ],
  ])
})
