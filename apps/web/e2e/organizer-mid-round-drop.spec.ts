import { expect, test } from '@playwright/test'
import {
  advanceButton,
  advanceStep,
  clickMenuItem,
  createTestTournament,
  ensureOrganization,
  enterResult,
  seedTestPlayers,
} from './helpers'

// Four players give round 1 two tables: one reports a played result, the
// other stays unreported so the mid-round drop has a match to concede. A
// single fixed round keeps the run minimal — the between-rounds drop and its
// bye are covered by the corrections spec.
const PLAYER_COUNT = 4

test('mid-round drop: an unreported match is conceded to the opponent', async ({
  page,
}) => {
  await page.goto('/admin')
  await ensureOrganization(page)
  const managerUrl = await createTestTournament(page, {
    name: `E2E Mid-Round Drop ${Date.now()}`,
    playerCount: PLAYER_COUNT,
    roundCount: 1,
  })

  await advanceStep(page, 'Publish & open registration')
  await seedTestPlayers(page, managerUrl, PLAYER_COUNT)

  await advanceStep(page, 'Generate pairings')
  await advanceStep(page, 'Publish pairings')
  await advanceStep(page, 'Start round timer')
  await page.goto(`${managerUrl}/pairings`)
  await expect(page.getByLabel('Unreported')).toHaveCount(2)

  // Table 1 reports normally; its 2–1 scoreline stays distinct from the
  // concession's required-wins–0 so the assertions can't cross-match.
  await enterResult(page, 0, 2, 1)
  await expect(page.getByText('wins 2–1')).toBeVisible()

  // Capture table 2's players: the first one drops mid-round, the second
  // inherits the concession win.
  const tableTwoRow = page
    .getByRole('row')
    .filter({ has: page.getByRole('button', { name: 'Manage table 2' }) })
  const playerParagraphs = tableTwoRow.locator('td').nth(1).locator('p')
  const droppedName = (await playerParagraphs.nth(0).innerText())
    .replace(/ vs\.$/, '')
    .trim()
  const opponentName = (await playerParagraphs.nth(1).innerText()).trim()

  // An empty table is still outstanding and can be settled by a drop.
  const search = page.getByRole('searchbox', {
    name: 'Search players or table number',
  })
  await search.fill('#2')
  const trigger = tableTwoRow.getByRole('button', { name: 'Manage table 2' })
  await trigger.press('Enter')
  await clickMenuItem(page, 'Mark table empty')
  const status = page.getByRole('dialog', { name: 'Mark table empty' })
  await status.getByRole('button', { name: 'Mark table empty' }).click()
  await expect(trigger).toBeFocused()
  await expect(search).toHaveValue('#2')
  await expect(tableTwoRow.getByText('Empty · result missing')).toBeVisible()

  // The blocked advance button names what it waits on, and the filter beside
  // the search lists it.
  const blocked = advanceButton(page, 'Waiting on 1 table')
  await expect(blocked).toBeDisabled()
  await expect(blocked).toHaveAttribute('title', /0 tables still playing/)
  await search.fill('')
  await expect(page.locator('tbody tr')).toHaveCount(2)
  await page
    .locator('button[aria-pressed]')
    .filter({ hasText: 'Waiting on 1 table' })
    .click()
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await expect(tableTwoRow).toBeVisible()

  // -- Drop while their match is still unreported ---------------------------
  await page.goto(`${managerUrl}/registrations`)
  await page.getByRole('button', { name: `Manage ${droppedName}` }).click()
  await clickMenuItem(page, 'Drop player')
  const dropDialog = page.getByRole('alertdialog', {
    name: `Drop ${droppedName}?`,
  })
  // The dialog itself warns about the match consequence before confirming.
  await expect(dropDialog.getByText(/conceded to their opponent/)).toBeVisible()
  await dropDialog.getByRole('button', { name: 'Drop player' }).click()
  await expect(page.getByText(`${droppedName} has been dropped.`)).toBeVisible()

  // -- The unfinished match became an immediate concession ------------------
  await page.goto(`${managerUrl}/pairings`)
  await expect(page.getByLabel('Unreported')).toHaveCount(0)
  await expect(page.getByText(`${opponentName} wins 2–0`)).toBeVisible()
  await expect(page.getByText('Empty · result missing')).toHaveCount(0)

  // The concession lands as its own typed audit event naming the dropped
  // player, not as an ordinary result entry.
  await page.goto(`${managerUrl}/log`)
  await expect(
    page.getByText(
      `${droppedName} conceded by dropping: ${droppedName} 0–2 ${opponentName} (round 1, table 2)`,
    ),
  ).toBeVisible()

  // -- The concession filled the round's last result, so play concludes -----
  await advanceStep(page, 'End round & post standings')
  await advanceStep(page, 'Complete tournament')
  await expect(advanceButton(page, 'Tournament complete')).toBeVisible()

  await page.goto(`${managerUrl}/standings`)
  await expect(page.locator('tbody tr')).toHaveCount(PLAYER_COUNT)
  await expect(page.getByText('Dropped', { exact: true })).toBeVisible()
})
