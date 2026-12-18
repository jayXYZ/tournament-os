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
import type { Page } from '@playwright/test'

// Four players give round 1 two tables, one per adjudication: table 1 is
// forfeited, table 2 has a no-show. A single fixed round keeps the run
// minimal — both awards fill the round, so play concludes off them alone.
const PLAYER_COUNT = 4

test('adjudication: a forfeit and a no-show award their matches without play', async ({
  page,
}) => {
  await page.goto('/admin')
  await ensureOrganization(page)
  const managerUrl = await createTestTournament(page, {
    name: `E2E Adjudication ${Date.now()}`,
    playerCount: PLAYER_COUNT,
    roundCount: 1,
  })

  await advanceStep(page, 'Hold to publish and open registration')
  await seedTestPlayers(page, managerUrl, PLAYER_COUNT)

  await advanceStep(page, 'Hold to generate pairings')
  await advanceStep(page, 'Hold to publish pairings')
  await page.goto(`${managerUrl}/pairings`)
  await expect(page.getByLabel('Unreported')).toHaveCount(2)

  const tableOne = await tablePlayers(page, 1)
  const tableTwo = await tablePlayers(page, 2)

  // -- Forfeit: the first player at table 1 loses without play --------------
  await page.getByRole('button', { name: 'Manage table 1' }).click()
  await clickMenuItem(page, 'Forfeit')
  const forfeitDialog = page.getByRole('dialog', { name: 'Record forfeit' })
  const recordForfeit = forfeitDialog.getByRole('button', {
    name: 'Record forfeit',
  })
  // Nothing is recorded until the organizer names who forfeits.
  await expect(recordForfeit).toBeDisabled()
  await forfeitDialog.getByLabel(`${tableOne.first} forfeits`).click()
  await expect(forfeitDialog.getByRole('status')).toContainText(
    `${tableOne.second} wins 2–0`,
  )
  await recordForfeit.click()
  await expect(forfeitDialog).toBeHidden()
  await expect(
    page.getByText(`${tableOne.second} wins 2–0`, { exact: true }),
  ).toBeVisible()
  await expect(page.getByText('Forfeit', { exact: true })).toBeVisible()

  // -- No-show: the second player at table 2 is absent ----------------------
  await page.getByRole('button', { name: 'Manage table 2' }).click()
  await clickMenuItem(page, 'No-show')
  const noShowDialog = page.getByRole('dialog', { name: 'Record no-show' })
  await noShowDialog.getByLabel(`${tableTwo.second} is absent`).click()
  await noShowDialog.getByRole('button', { name: 'Record no-show' }).click()
  await expect(noShowDialog).toBeHidden()
  await expect(
    page.getByText(`${tableTwo.first} wins 2–0`, { exact: true }),
  ).toBeVisible()
  await expect(page.getByText('No show', { exact: true })).toBeVisible()
  await expect(page.getByLabel('Unreported')).toHaveCount(0)

  // -- Each lands as its own typed audit event, and the no-show dropped -----
  await page.goto(`${managerUrl}/log`)
  await expect(
    page.getByText(
      `${tableOne.first} forfeited: ${tableOne.first} 0–2 ${tableOne.second} (round 1, table 1)`,
    ),
  ).toBeVisible()
  await expect(
    page.getByText(
      `${tableTwo.second} was a no-show: ${tableTwo.first} 2–0 ${tableTwo.second} (round 1, table 2)`,
    ),
  ).toBeVisible()
  // The drop concedes nothing on top of the no-show.
  await expect(page.getByText(/conceded by dropping/)).toHaveCount(0)

  // Correcting the award leaves participation alone.
  await page.goto(`${managerUrl}/pairings`)
  await enterResult(page, 1, 1, 2)
  await expect(
    page.getByText(`${tableTwo.second} wins 2–1`, { exact: true }),
  ).toBeVisible()
  await page.goto(`${managerUrl}/log`)
  await expect(
    page.getByText(
      `Recorded ${tableTwo.first} 1–2 ${tableTwo.second} (round 1, table 2)`,
    ),
  ).toBeVisible()
  await expect(
    page.getByText(`Previous result: ${tableTwo.first} 2–0 ${tableTwo.second}`),
  ).toBeVisible()
  await page.goto(`${managerUrl}/registrations`)
  await expectStatus(page, tableTwo.second, 'dropped')
  await expectStatus(page, tableOne.first, 'active')
  await advanceStep(page, 'Hold to complete round and post standings')
  await advanceStep(page, 'Hold to complete tournament')
  await expect(advanceButton(page, 'Tournament complete')).toBeVisible()

  // Only the absent player was dropped: a forfeit keeps its player in.
  await page.goto(`${managerUrl}/standings`)
  await expect(page.locator('tbody tr')).toHaveCount(PLAYER_COUNT)
  await expect(page.getByText('Dropped', { exact: true })).toHaveCount(1)
  await expectPlacement(page, tableOne.second, 1, true)
  await expectPlacement(page, tableTwo.second, 2, true)
  await expectPlacement(page, tableTwo.first, 3, false)
  await expectPlacement(page, tableOne.first, 4, false)
  await expect(
    page.getByRole('row').filter({ hasText: tableTwo.second }),
  ).toContainText('Dropped')
})

test('disqualification: the player loses their open match and leaves the standings', async ({
  page,
}) => {
  await page.goto('/admin')
  await ensureOrganization(page)
  const managerUrl = await createTestTournament(page, {
    name: `E2E Disqualification ${Date.now()}`,
    playerCount: PLAYER_COUNT,
    roundCount: 1,
  })

  await advanceStep(page, 'Hold to publish and open registration')
  await seedTestPlayers(page, managerUrl, PLAYER_COUNT)
  await advanceStep(page, 'Hold to generate pairings')
  await advanceStep(page, 'Hold to publish pairings')
  await page.goto(`${managerUrl}/pairings`)
  await expect(page.getByLabel('Unreported')).toHaveCount(2)
  const tableOne = await tablePlayers(page, 1)
  const tableTwo = await tablePlayers(page, 2)

  // -- Disqualify the first player at table 1 while their match is open -----
  await page.goto(`${managerUrl}/registrations`)
  await page.getByRole('button', { name: `Manage ${tableOne.first}` }).click()
  // The TanStack Router devtools can cover the last menu item on short screens.
  const disqualify = page.getByRole('menuitem', { name: 'Disqualify player' })
  await expect(disqualify).toBeEnabled()
  await disqualify.press('Enter')
  const dialog = page.getByRole('dialog', {
    name: 'Disqualify player',
  })
  // The dialog states the match consequence and that there is no undo.
  await expect(dialog.getByRole('status')).toContainText(
    `${tableOne.second} wins 2–0`,
  )
  await expect(dialog.getByText(/cannot be undone/)).toBeVisible()
  const review = dialog.getByRole('button', { name: 'Review disqualification' })
  await expect(review).toBeDisabled()
  await dialog.getByLabel(/Private reason/).fill('Test decision')
  await review.click()
  const confirm = page.getByRole('alertdialog', {
    name: `Disqualify ${tableOne.first}?`,
  })
  await confirm.getByRole('button', { name: 'Cancel' }).click()
  await review.click()
  await confirm.getByRole('button', { name: 'Disqualify player' }).click()
  await expect(
    page.getByText(`${tableOne.first} has been disqualified.`),
  ).toBeVisible()

  await expectStatus(page, tableOne.first, 'disqualified')
  await expectStatus(page, tableOne.second, 'active')

  // -- Their open match went to the opponent --------------------------------
  await page.goto(`${managerUrl}/pairings`)
  await expect(
    page.getByText(`${tableOne.second} wins 2–0`, { exact: true }),
  ).toBeVisible()
  await expect(page.getByText('DQ', { exact: true })).toBeVisible()
  await expect(page.getByLabel('Unreported')).toHaveCount(1)

  // -- The journal keeps the disqualification, its reason, and the loss -----
  await page.goto(`${managerUrl}/log`)
  await expect(
    page.getByText(`Disqualified ${tableOne.first}: Test decision`),
  ).toBeVisible()
  await expect(
    page.getByText(
      `${tableOne.first} lost by disqualification: ${tableOne.first} 0–2 ${tableOne.second} (round 1, table 1)`,
    ),
  ).toBeVisible()

  // -- They take no place in the final standings ----------------------------
  await page.goto(`${managerUrl}/pairings`)
  await enterResult(page, 1, 2, 1)
  await advanceStep(page, 'Hold to complete round and post standings')
  await advanceStep(page, 'Hold to complete tournament')
  await expect(advanceButton(page, 'Tournament complete')).toBeVisible()
  await page.goto(`${managerUrl}/standings`)
  await expect(page.locator('tbody tr')).toHaveCount(PLAYER_COUNT - 1)
  await expect(page.getByText(tableOne.first)).toHaveCount(0)
  await expectPlacement(page, tableOne.second, 1, true)
  await expectPlacement(page, tableTwo.first, 2, true)
  await expectPlacement(page, tableTwo.second, 3, false)
})

async function expectStatus(page: Page, name: string, status: string) {
  const row = page.getByRole('row').filter({ hasText: name })
  await expect(row.getByText(status, { exact: true })).toBeVisible()
}

// All winners have 33% OMW, and all losers have 100% OMW. The 2–0
// winner outranks the 2–1 winner on GWP, and 1–2 outranks 0–2.
async function expectPlacement(
  page: Page,
  name: string,
  rank: number,
  won: boolean,
) {
  const row = page.locator('tbody tr').nth(rank - 1)
  await expect(row).toContainText(name)
  await expect(row.getByRole('cell').first()).toHaveText(String(rank))
  await expect(row.getByRole('cell').nth(2)).toHaveText(won ? '3' : '0')
  await expect(row).toContainText(won ? '1–0–0' : '0–1–0')
}

// The two names on a table's score slip, in the order the slip lists them.
async function tablePlayers(page: Page, tableNumber: number) {
  const row = page.getByRole('row').filter({
    has: page.getByRole('button', { name: `Manage table ${tableNumber}` }),
  })
  const paragraphs = row.locator('td').nth(1).locator('p')
  return {
    first: (await paragraphs.nth(0).innerText()).replace(/ vs\.$/, '').trim(),
    second: (await paragraphs.nth(1).innerText()).trim(),
  }
}
