import { test } from '@playwright/test'
import { disqualification, forfeitAndNoShow } from './adjudication'
import {
  advanceStep,
  createTestTournament,
  ensureOrganization,
  seedTestPlayers,
} from './helpers'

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
  await forfeitAndNoShow(page, managerUrl)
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
  await disqualification(page, managerUrl)
})
