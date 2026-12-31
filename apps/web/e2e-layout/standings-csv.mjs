// Run from apps/web. Only the synthetic Convex test results are replayed.
// Use Python's independent CSV reader and writer for byte-level comparison.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, expect, webkit } from '@playwright/test'
import { serve } from './harness.mjs'

const dir = mkdtempSync(join(tmpdir(), 'standings-'))
try {
  execFileSync(
    'pnpm',
    ['--filter', '@paper-pairings/backend', 'test', 'standingsCsv'],
    {
      env: { ...process.env, VITEST_MAX_WORKERS: '2', F2_REHEARSAL_DIR: dir },
      stdio: 'inherit',
    },
  )
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch()
    try {
      for (const scope of ['round', 'phase', 'final'])
        await check(browser, scope)
      await check(browser, 'round', true)
    } finally {
      await browser.close()
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}

async function check(browser, scope, favorites = false) {
  const fixture = join(dir, scope + '.json')
  const { board, file } = JSON.parse(readFileSync(fixture, 'utf8'))
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  await page.route('**/*', serve)
  const errors = []
  page.on('pageerror', (error) => errors.push(error))
  const attempts = []
  const { rows, ...preview } = file
  await page.exposeFunction('csvQuery', (args) => {
    attempts.push(args)
    if (args.scope !== scope) return null
    return args.expectedToken ? file : preview
  })
  await page.addInitScript(
    ({ board, rows }) => {
      window.standingsReplay = {
        board,
        rows: rows.map((standing, index) => ({
          // Match the layout fixture's single favorite without adding IDs to the file.
          standing: { ...standing, playerId: 'reg' + index },
          playerName: standing.player,
          registrationStatus: 'active',
        })),
        query: (args) => window.csvQuery(args),
      }
    },
    { board, rows },
  )
  await page.goto('https://layout.test/admin/tournaments/LOCAL/standings')
  const button = (name) => page.getByRole('button', { name, exact: true })
  const search = page.getByPlaceholder('Search players')
  if (favorites) {
    await button('My favorites').click()
    await expect(page.locator('tbody tr')).toHaveCount(1)
    await expect(page.getByRole('img', { name: 'My favorite' })).toHaveCount(1)
  } else if (scope === 'round') {
    await button('Next').click()
    await expect(page.getByText('Page 2 of 2')).toBeVisible()
  } else {
    await search.fill('nobody-has-this-name')
    await expect(page.getByText('No players match your search.')).toBeVisible()
  }
  await button('Export CSV').click()
  const dialog = page.getByRole('dialog')
  const select = dialog.locator('select')
  await expect(select.locator('option:checked')).toHaveText(
    'Through round ' + file.round,
  )
  if (scope !== 'round')
    await select.selectOption({
      label: scope === 'phase' ? 'Phase 1 standings' : 'Final standings',
    })
  await expect(dialog.getByRole('status')).toContainText(
    file.count + ' players',
  )
  const waiting = page.waitForEvent('download')
  await button('Download CSV').click()
  const download = await waiting
  expect(download.suggestedFilename()).toBe(
    (scope === 'round' ? 'test' : 'prize') +
      '-cup-phase-' +
      (scope === 'final' ? 2 : 1) +
      '-round-' +
      file.round +
      '-' +
      scope +
      '.csv',
  )
  execFileSync(
    'python3',
    ['e2e-layout/verify-standings.py', fixture, await download.path(), scope],
    { stdio: 'inherit' },
  )
  const request = attempts.at(-1)
  expect(request.expectedToken).toBe(file.token)
  expect(request.scope).toBe(scope)
  expect(request.tournamentId).toBe(board.tournament._id)
  expect(request.roundId).toBe(board.phases.flatMap((p) => p.rounds).at(-1)._id)
  expect(new Set(attempts.map((a) => a.requestKey)).size).toBe(attempts.length)
  if (favorites) {
    await expect(button('My favorites')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('tbody tr')).toHaveCount(1)
  } else if (scope === 'round')
    await expect(page.getByText('Page 2 of 2')).toBeVisible()
  else await expect(search).toHaveValue('nobody-has-this-name')
  expect(errors).toEqual([])
  console.log(
    browser.browserType().name(),
    favorites ? 'filtered round' : scope,
    file.count,
    'rows matched print and expected bytes',
  )
  await page.close()
}
