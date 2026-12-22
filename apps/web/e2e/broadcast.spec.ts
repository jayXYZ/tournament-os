import { expect, test } from '@playwright/test'
import { rehearse } from '../../../scripts/broadcast/rehearsal.mjs'
import { measureLife } from '../e2e-broadcast/timing'
import { bundles } from '../e2e-broadcast/bundle.mjs'
import type { Identity } from '../e2e-broadcast/viewer'
import type {
  Browser,
  BrowserContext,
  Page,
  WebSocketRoute,
} from '@playwright/test'

type Fixture = {
  url: string
  owner: Identity
  helper: Identity
  other: Identity
  publicCode: string
  rosterCode: string
  link: string
  previewTable: (table: number) => Promise<void>
  record: (a: number, b: number) => Promise<void>
  startClock: () => Promise<void>
  rotate: () => Promise<void>
  withdrawName: () => Promise<void>
}

test.use({
  actionTimeout: 15_000,
  trace: 'off',
  video: 'off',
  screenshot: 'off',
  storageState: { cookies: [], origins: [] },
})

async function guests(browser: Browser, url: string) {
  const origin = url
  const { html, assets } = await bundles(url)
  const failures: Array<string> = []
  const contexts: Array<BrowserContext> = []
  async function open(
    identity: Identity | null,
    width: number,
    height: number,
  ) {
    const context = await browser.newContext({
      viewport: { width, height },
      serviceWorkers: 'block',
    })
    contexts.push(context)
    // Chromium treats in-memory documents as outside the loopback network.
    await context.grantPermissions(['local-network-access'], { origin })
    let disconnected = false
    const sockets = new Set<WebSocketRoute>()
    let recovery: { firstKind?: string } | undefined
    await context.routeWebSocket('**/*', (socket) => {
      if (
        disconnected ||
        !socket.url().startsWith(url.replace('http:', 'ws:') + '/')
      )
        return void socket.close()
      sockets.add(socket)
      const server = socket.connectToServer()
      // A blank DOM during an outage doesn't prove we reconnected. Watch
      // the anonymous source's next real subscription without keeping links
      // or the contents of a graphic.
      // Each socket keeps its own outage's record, so even a late callback
      // from an old socket cannot satisfy a later assertion.
      const attempt = recovery
      if (attempt)
        server.onMessage((raw) => {
          socket.send(raw)
          if (attempt.firstKind !== undefined) return
          const message = JSON.parse(String(raw)) as {
            type: string
            modifications?: Array<{ type: string; value?: { kind?: string } }>
          }
          if (message.type !== 'Transition') return
          const update = message.modifications?.find(
            (item) =>
              item.type === 'QueryUpdated' || item.type === 'QueryFailed',
          )
          if (update)
            attempt.firstKind =
              update.type === 'QueryFailed'
                ? 'failed'
                : (update.value?.kind ?? 'invalid')
        })
    })
    await context.route('**/*', (route) => {
      const request = route.request()
      const target = new URL(request.url())
      if (target.origin === url && target.pathname.startsWith('/api/'))
        return disconnected ? route.abort() : route.continue()
      if (target.origin !== origin) return route.abort()
      const path = target.pathname
      if (request.isNavigationRequest() && !path.startsWith('/build/obs/')) {
        return route.fulfill({ contentType: 'text/html', body: html })
      }
      const body = assets.get(path)
      if (!body) return route.fulfill({ status: 204 })
      const contentType = path.endsWith('.html')
        ? 'text/html'
        : path.endsWith('.js')
          ? 'text/javascript'
          : path.endsWith('.css')
            ? 'text/css'
            : 'application/octet-stream'
      return route.fulfill({
        contentType,
        body: typeof body === 'string' ? body : Buffer.from(body),
      })
    })
    const page = await context.newPage()
    page.on('pageerror', (err) => failures.push(err.name))
    if (identity)
      await page.addInitScript((person) => {
        window.rehearsalIdentity = person
      }, identity)
    return {
      page,
      firstRecoveryKind: () => recovery?.firstKind,
      async offline(value: boolean) {
        disconnected = value
        recovery = !identity && !value ? {} : undefined
        await context.setOffline(value)
        if (value) {
          await Promise.all([...sockets].map((s) => s.close()))
          sockets.clear()
        }
      },
    }
  }
  return {
    open,
    failures,
    close: () => Promise.all(contexts.map((context) => context.close())),
  }
}

const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true })
async function choose(page: Page, table: number) {
  await button(page, 'Choose table').click()
  await page
    .getByRole('dialog')
    .getByRole('button', { name: new RegExp('^Table ' + table + ' ') })
    .click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const willing = page.getByRole('checkbox', { name: 'Willing to appear' })
  for (const check of await willing.all()) {
    if (await check.isChecked()) continue
    await check.click()
    await expect(check).toBeChecked()
  }
  await expect(button(page, 'Swap sides')).toBeVisible()
}
async function sourceURL(page: Page) {
  await button(page, 'OBS setup').click()
  await expect(page.getByLabel('OBS source URL')).toHaveCount(0)
  await button(page, 'Reveal URL').click()
  const address = await page.getByLabel('OBS source URL').inputValue()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  return address
}
async function switchViewer(page: Page, viewer: Identity | null) {
  await page.evaluate((identity) => {
    window.rehearsalIdentity = identity
    window.dispatchEvent(new Event('fixture-viewer'))
  }, viewer)
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((finish) => {
    resolve = finish
  })
  return { promise, resolve }
}

async function loseMutation(page: Page, url: string) {
  await page.route(
    url + '/api/mutation',
    async (route) => {
      await route.fetch()
      await route.abort()
    },
    { times: 1 },
  )
}

async function holdViewer(page: Page, url: string) {
  // Hold only the delivery of a real viewer response. Other commands
  // (including simultaneous withdrawals) keep their own HTTP requests.
  const path = url + '/api/query'
  await page.evaluate((endpoint) => {
    const original = window.fetch
    const resume = new Promise<void>((resolve) =>
      window.addEventListener('resume-viewer', () => resolve(), { once: true }),
    )
    window.fetch = async (input, options) => {
      if (String(input) !== endpoint) return original(input, options)
      window.fetch = original
      const response = await original(input, options)
      await resume
      return response
    }
  }, path)
  const sent = page.waitForResponse(path).then((response) => {
    const body = response.request().postDataJSON() as { path: string }
    expect(body.path).toBe('users:viewerSubject')
    expect(response.ok()).toBe(true)
  })
  return {
    sent,
    release: () =>
      page.evaluate(() => window.dispatchEvent(new Event('resume-viewer'))),
  }
}

async function hide(page: Page, hidden: boolean) {
  await page.evaluate((value) => {
    Object.defineProperty(document, 'hidden', { value, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
}

async function expireWhileOffline(
  client: { page: Page; offline: (value: boolean) => Promise<void> },
  identity: Identity,
  refresh = 1,
) {
  await client.offline(true)
  await switchViewer(client.page, { ...identity, token: '', refresh })
  await expect(
    client.page.getByText("We couldn't verify your account"),
  ).toBeVisible()
  await switchViewer(client.page, { ...identity, refresh })
  await client.offline(false)
}

function canUnload(page: Page) {
  return page.evaluate(() =>
    window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
  )
}

async function claim(desk: Page, phone: Page, url: string, suspend = false) {
  const claimed = deferred<void>()
  await phone.route(
    url + '/api/mutation',
    async (route) => {
      const response = await route.fetch()
      await claimed.promise
      await route.fulfill({ response })
    },
    { times: 1 },
  )
  await button(phone, 'Claim controller').click()
  await expect(desk.getByText(/Phone · Coverage · Active/)).toBeVisible()
  await expect(phone.getByText('Claiming controller…')).toBeVisible()
  await expect(phone.getByText(/Read only/)).toHaveCount(0)
  if (suspend) await hide(phone, true)
  const delivered = phone.waitForResponse(url + '/api/mutation')
  claimed.resolve()
  await (await delivered).finished()
  if (suspend) {
    await hide(phone, false)
    await button(phone, 'Totals checked').click()
  }
}

async function grant(page: Page) {
  await button(page, 'Grant phone control').click()
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Coverage/ })
    .click()
  await expect(page.getByText(/Awaiting claim/)).toBeVisible()
}

test('the production desk, a visiting helper and anonymous OBS share only the selected graphic', async ({
  browser,
}) => {
  await rehearse(async (f: Fixture) => {
    const origin = f.url
    const crew = await guests(browser, f.url)
    try {
      const studio = await crew.open(f.owner, 1440, 935)
      const mobile = await crew.open(f.helper, 320, 620)
      const output = await crew.open(null, 1920, 1080)
      const { page: desk } = studio
      const { page: phone } = mobile
      const { page: obs } = output
      const obsLife = obs.locator('.pp-bug-life')
      const games = obs.locator('.pp-bug-side .pp-bug-label')
      const preview = desk.getByRole('region', { name: 'Preview' })
      const live = desk.getByRole('region', { name: 'On air' })
      const take = button(desk, 'Take')
      const clear = button(desk, 'Clear')
      await desk.goto(
        origin + '/admin/tournaments/' + f.publicCode + '/broadcast',
      )
      await phone.goto(origin + '/staff/' + f.link)
      await expect(
        phone.getByRole('heading', { name: 'Winter Open' }),
      ).toBeVisible()
      await expect(
        phone.getByRole('link', { name: /Open controller/ }),
      ).toHaveCount(0)
      await button(desk, 'Enable broadcast').click()
      const url = await sourceURL(desk)
      await obs.goto(url)
      await expect(obs.locator('.pp-bug')).toHaveCount(0)
      await button(desk, 'Test signal').click()
      await expect(preview).toContainText('Alex Rivers')
      await expect(live).not.toContainText('Alex Rivers')
      await take.evaluate((node) => {
        node.ownerDocument.addEventListener('click', (e) => {
          const target = e.target as Element
          if (target.closest('button')?.textContent.trim() === 'Take')
            performance.mark('keyboard-take')
        })
      })
      await take.focus()
      await desk.keyboard.down('Enter')
      await expect(obsLife).toHaveText(['17', '9'])
      await expect(take).toBeFocused()
      await desk.keyboard.down('Enter')
      await desk.keyboard.up('Enter')
      expect(
        await desk.evaluate(
          () => performance.getEntriesByName('keyboard-take').length,
        ),
      ).toBe(1)
      // Switching to OBS during the viewer preflight cannot cancel Clear.
      const emergency = await holdViewer(desk, f.url)
      await clear.click()
      await emergency.sent
      const pairings = desk.getByRole('link', { name: 'Pairings', exact: true })
      const broadcastPath = desk.url()
      await pairings.click()
      await expect(
        desk.getByText(/Wait for confirmation before leaving/),
      ).toBeVisible()
      await expect(desk).toHaveURL(broadcastPath)
      await hide(desk, true)
      await expect(desk.getByText(/Disconnected/)).toBeVisible()
      await emergency.release()
      await expect(obs.locator('.pp-bug')).toHaveCount(0)
      await hide(desk, false)
      await expect(clear).toBeEnabled()
      const sidebar = desk.locator('[data-slot="sidebar"][data-state]')
      await desk
        .locator('[data-slot="sidebar-trigger"]:visible')
        .first()
        .click()
      await expect(sidebar).toHaveAttribute('data-state', 'collapsed')
      await pairings.click()
      await expect(desk).toHaveURL(/\/pairings$/)
      await expect(sidebar).toHaveAttribute('data-state', 'collapsed')
      await desk.getByRole('link', { name: 'Broadcast', exact: true }).click()
      await expect(desk).toHaveURL(broadcastPath)
      await expect(sidebar).toHaveAttribute('data-state', 'collapsed')
      await choose(desk, 1)
      const permission = desk
        .getByRole('checkbox', { name: 'Willing to appear' })
        .first()
      await permission.focus()
      await f.previewTable(3)
      await expect(
        desk.getByRole('heading', { name: /Table 3$/ }).first(),
      ).toBeVisible()
      await expect(permission).not.toBeFocused()
      await desk.keyboard.press('Space')
      await expect(permission).not.toBeChecked()
      await choose(desk, 1)
      await f.startClock()
      await expect(preview.locator('.pp-bug-life')).toHaveText(['20', '20'])
      await expect(obs.locator('.pp-bug')).toHaveCount(0)
      await grant(desk)
      await phone
        .getByRole('link', { name: 'Open controller · Table 1' })
        .click()
      const confirmClaim = button(phone, 'Claim controller')
      await confirmClaim.focus()
      await phone.keyboard.down('Space')
      await grant(desk)
      await expect(confirmClaim).not.toBeFocused()
      await phone.keyboard.up('Space')
      await expect(confirmClaim).toBeEnabled()
      // The claim wins the race with Revoke. The new revision is an
      // active writer rather than proof the grant was removed.
      const revoking = await holdViewer(desk, f.url)
      await button(desk, 'Revoke control').click()
      await revoking.sent
      await claim(desk, phone, f.url)
      await revoking.release()
      await expect(desk.getByText(/Revocation unconfirmed/)).toBeVisible()
      await expireWhileOffline(studio, f.owner)
      await expect(desk.getByText(/Interrupted request/)).toBeVisible()
      await expect(desk.getByText(/Phone · Coverage · Active/)).toBeVisible()
      await button(desk, 'Dismiss').click()
      await expect(
        phone.getByRole('heading', { name: /Who is on camera left/ }),
      ).toBeFocused()
      await phone.getByRole('button', { name: 'A · Player A' }).click()
      await expect(
        phone.getByRole('heading', { name: /Best of/ }),
      ).toBeFocused()
      const leaving = deferred<string>()
      phone.once('dialog', async (dialog) => {
        leaving.resolve(dialog.message())
        await dialog.dismiss()
      })
      await phone.getByRole('link', { name: 'Staff board' }).click()
      expect(await leaving.promise).toContain('Leave the controller')
      await expect(
        phone.getByText('Synced', { exact: false }).first(),
      ).toBeVisible()
      await take.click()
      await expect(obsLife).toHaveText(['20', '20'])
      await expect(obs.locator('.pp-bug-time')).toBeVisible()
      await expect(obs.locator('body')).not.toContainText('Coverage')
      if (process.env.PP_BROADCAST_SAMPLES === '1')
        await measureLife(phone, obs)
      const minusA = button(phone, 'Remove life from A · Player A')
      await minusA.focus()
      await phone.keyboard.press('Space')
      await minusA.click()
      await minusA.click()
      await expect(obsLife).toHaveText(['17', '20'])
      await button(phone, 'Check sides').click()
      await button(phone, 'Cancel').click()
      await button(phone, 'Check sides').click()
      await button(phone, 'B · Player B').click()
      await button(desk, 'Use in Preview').click()
      await expect(
        desk.getByText('Matches Preview. Take to confirm.'),
      ).toBeVisible()
      await button(phone, 'Check sides').click()
      await expect(preview.locator('.pp-bug-life')).toHaveText(['20', '17'])
      await expect(obsLife).toHaveText(['17', '20'])
      await take.click()
      await expect(obsLife).toHaveText(['20', '17'])
      await expect(
        phone.getByRole('heading', { name: /Who is on camera left/ }),
      ).toHaveCount(0)
      await minusA.click()
      await expect(obsLife).toHaveText(['20', '16'])
      await button(phone, 'Undo life').click()
      await expect(obsLife).toHaveText(['20', '17'])
      await expect(phone.locator('body')).not.toContainText('OBS')
      await expect(phone.locator('body')).not.toContainText('Official games')
      expect(
        await phone.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true)
      await phone.setViewportSize({ width: 635, height: 320 })
      expect(
        await phone.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true)
      await phone.setViewportSize({ width: 320, height: 620 })
      await expect(desk.getByText(/Phone · Coverage · Active/)).toBeVisible()
      await expect(obsLife).toHaveText(['20', '17'])
      // A second tab has no writer token, even on the same account.
      const spare = await crew.open(f.helper, 390, 844)
      await spare.page.goto(phone.url())
      await expect(spare.page.getByText(/Read only/)).toBeVisible()
      await expect(button(spare.page, 'Claim controller')).toHaveCount(0)

      // Lose the HTTP response after commit. The socket and a fresh read
      // must identify that command without sending a replacement.
      await phone.route(
        f.url + '/api/mutation',
        async (route) => {
          const body = route.request().postDataJSON() as { path: string }
          expect(body.path).toBe('tournaments/broadcast:observe')
          await route.fetch()
          await route.abort()
        },
        { times: 1 },
      )
      await minusA.click()
      await expect(obsLife).toHaveText(['20', '16'])
      await expect(
        phone.getByText(/last submitted change was saved/),
      ).toBeVisible()
      await expect(minusA).toHaveCount(0)
      await button(phone, 'Totals checked').click()
      await button(phone, 'Undo life').click()
      await expect(obsLife).toHaveText(['20', '17'])

      // A local life change never waits in a reconnect queue.
      await mobile.offline(true)
      await expect(phone.getByText(/Input paused/)).toBeVisible()
      await expect(minusA).toHaveCount(0)
      await mobile.offline(false)
      await button(phone, 'Totals checked').click()
      await expect(minusA).toBeEnabled()
      await button(phone, 'Game won by A · Player A').click()
      await button(phone, 'Confirm win').click()
      await expect(button(phone, 'Game won by A · Player A')).toBeFocused()
      await expect(obsLife).toHaveText(['20', '20'])
      await button(phone, 'Undo game win').click()
      await button(phone, 'Undo change').click()
      await expect(obsLife).toHaveText(['20', '17'])
      await button(phone, 'Drawn game').click()
      await button(phone, 'Confirm draw').click()
      await expect(button(phone, 'Drawn game')).toBeFocused()
      await expect(obs.locator('.pp-bug-banner')).toContainText('1 draw')
      await button(phone, 'Undo draw').click()
      await button(phone, 'Undo change').click()
      await expect(obsLife).toHaveText(['20', '17'])

      // A failed token refresh keeps the claim in this tab and requires
      // server totals to be checked again before scoring can resume.
      await expireWhileOffline(mobile, f.helper)
      await button(phone, 'Totals checked').click()
      await expect(minusA).toBeEnabled()

      // Losing the producer does not take the match off air.
      await studio.offline(true)
      await expect(desk.getByText(/Disconnected/).first()).toBeVisible()
      await expect(take).toHaveCount(0)
      await minusA.click()
      await expect(obsLife).toHaveText(['20', '16'])
      await studio.offline(false)
      await expect(live.locator('.pp-bug-life')).toHaveText(['20', '16'])

      // A revocation and handoff during a gap stop the old writer.
      await mobile.offline(true)
      await loseMutation(desk, f.url)
      await button(desk, 'Revoke control').click()
      await expect(desk.getByText(/No operator/)).toBeVisible()
      await expect(
        desk.getByText(/Wait for confirmation before leaving/),
      ).toHaveCount(0)
      await expect(desk.getByText(/Revocation unconfirmed/)).toHaveCount(0)
      await mobile.offline(false)
      await expect(
        phone.getByRole('heading', { name: 'Control unavailable' }),
      ).toBeVisible()
      await expect(minusA).toHaveCount(0)
      // A revoked phone can be put away without the leave warning
      // reappearing when the socket or visibility changes.
      await hide(phone, true)
      await expect(phone.getByText(/Input paused/)).toBeVisible()
      expect(await canUnload(phone)).toBe(true)
      await hide(phone, false)
      await expect(phone.getByText('Control unavailable')).toBeVisible()
      // Reclaiming in the original tab must ignore its previous token.
      await grant(desk)
      await claim(desk, phone, f.url, true)
      const sideB = button(phone, 'B · Player B')
      await expect(minusA).toHaveCount(0)
      await expect(button(phone, 'Cancel')).toHaveCount(0)
      // Changing the on-air orientation must retire a held answer, but
      // this writer has not confirmed a side yet.
      await sideB.focus()
      await phone.keyboard.down('Space')
      await button(desk, 'Swap sides').click()
      await expect(preview.locator('.pp-bug-life')).toHaveText(['16', '20'])
      await take.click()
      await expect(obsLife).toHaveText(['16', '20'])
      await expect(sideB).not.toBeFocused()
      await phone.keyboard.up('Space')
      await expect(sideB).toBeEnabled()
      await expect(minusA).toHaveCount(0)
      await button(desk, 'Swap sides').click()
      await expect(preview.locator('.pp-bug-life')).toHaveText(['20', '16'])
      await take.click()
      await expect(obsLife).toHaveText(['20', '16'])
      // An answer that never reached the server still needs to be given.
      await phone.route(f.url + '/api/mutation', (route) => route.abort(), {
        times: 1,
      })
      await sideB.click()
      await button(phone, 'Totals checked').click()
      await expect(minusA).toHaveCount(0)
      await expect(button(phone, 'Cancel')).toHaveCount(0)
      await sideB.click()
      await expect(minusA).toBeEnabled()
      await grant(desk)
      await button(spare.page, 'Claim controller').click()
      await button(spare.page, 'B · Player B').click()
      await expect(phone.getByText(/Read only/)).toBeVisible()
      await button(spare.page, 'Remove life from B · Player B').click()
      await expect(obsLife).toHaveText(['19', '16'])
      await switchViewer(spare.page, null)
      await expect(
        button(spare.page, 'Sign in to open controller'),
      ).toBeVisible()
      await switchViewer(spare.page, f.other)
      await expect(spare.page.getByText('Control unavailable')).toBeVisible()
      await switchViewer(spare.page, f.helper)
      await expect(spare.page.getByText(/Read only/)).toBeVisible()

      await button(desk, 'Take over at desk').click()
      await button(desk, 'Take over').click()
      await expect(button(desk, 'Correct totals')).toBeVisible()
      await expect(
        phone.getByRole('heading', { name: 'Control unavailable' }),
      ).toBeVisible()
      await expireWhileOffline(studio, f.owner, 2)
      await button(desk, 'Totals checked').click()
      await button(desk, 'Correct totals').click()
      await desk.getByRole('textbox', { name: /^B · .* life$/ }).fill('9')
      await desk.getByRole('textbox', { name: /^A · .* life$/ }).fill('17')
      await button(desk, 'Review correction').focus()
      await desk.keyboard.down('Enter')
      await expect(
        desk.getByRole('group', { name: 'Review corrected totals' }),
      ).toBeFocused()
      await desk.keyboard.down('Enter')
      await desk.keyboard.up('Enter')
      await expect(button(desk, 'Apply correction')).toBeVisible()
      await expect(obsLife).toHaveText(['19', '16'])
      await button(desk, 'Apply correction').click()
      await expect(button(desk, 'Correct totals')).toBeFocused()
      await expect(obsLife).toHaveText(['9', '17'])

      // A result freezes tracking. A corrected result requires another Take.
      await expect(games).toHaveText(['0 games won', '0 games won'])
      await f.record(2, 1)
      await expect(button(desk, 'Correct totals')).toHaveCount(0)
      await expect(obs.locator('.pp-bug-time')).toHaveCount(0)
      await expect(obsLife).toHaveText(['9', '17'])
      await expect(desk.getByText(/Scores differ/)).toBeVisible()
      await button(desk, 'Preview result').click()
      await expect(preview.locator('.pp-bug-score')).toHaveText('1 – 2')
      await take.click()
      await expect(obs.locator('.pp-bug-score')).toHaveText('1 – 2')
      await f.record(1, 2)
      await expect(obs.locator('.pp-bug')).toHaveCount(0)
      await button(desk, 'Preview result').click()
      await take.click()
      await expect(obs.locator('.pp-bug-score')).toHaveText('2 – 1')
      await expect(obs.locator('body')).not.toContainText(
        'Private correction note',
      )

      // The same URL follows the second table, starting from a fresh 20–20.
      await clear.click()
      await expect(obs.locator('.pp-bug')).toHaveCount(0)
      // A keydown reviews exactly one selection. Another producer staging
      // a new match before keyup must not Take it on this desk.
      await choose(desk, 4)
      await button(desk, 'Test signal').click()
      await expect(preview).toContainText('Alex Rivers')
      await expect(take).toBeEnabled()
      await take.focus()
      await desk.keyboard.down('Space')
      await f.previewTable(4)
      await expect(preview).toContainText('Table 4')
      await expect(take).toBeEnabled()
      await expect(take).not.toBeFocused()
      await desk.keyboard.up('Space')
      await expect(live).toContainText('Output is clear')
      for (let table = 5; table <= 10; table++) await f.previewTable(table)
      await choose(desk, 2)
      await take.click()
      await expect(obsLife).toHaveText(['20', '20'])
      await expect(obs.locator('.pp-bug-banner')).toContainText('Table 2')
      expect(obs.url() === url).toBe(true)
      const allowNames = desk
        .getByRole('checkbox', { name: 'May show name' })
        .first()
      await allowNames.click()
      await expect(preview.locator('.pp-bug-name').first()).toContainText(
        'Test Player',
      )
      await expect(obs.locator('.pp-bug-name').first()).toHaveText('Player A')
      await desk.getByRole('radio', { name: 'sunset' }).click()
      await expect(preview.locator('.pp-bug')).toHaveAttribute(
        'data-palette',
        'sunset',
      )
      await expect(obs.locator('.pp-bug')).toHaveAttribute(
        'data-palette',
        'mint',
      )
      await take.click()
      await expect(obs.locator('.pp-bug-name').first()).toContainText(
        'Test Player',
      )
      await expect(obs.locator('.pp-bug')).toHaveAttribute(
        'data-palette',
        'sunset',
      )
      await obs.reload()
      await expect(obsLife).toHaveText(['20', '20'])

      // Do not turn a held withdrawal into consent when a second desk
      // withdraws the same name before the local key is released.
      await allowNames.focus()
      await desk.keyboard.down('Space')
      await f.withdrawName()
      await expect(allowNames).not.toBeChecked()
      await expect(allowNames).not.toBeFocused()
      await desk.keyboard.up('Space')
      await expect(obs.locator('.pp-bug')).toHaveCount(0)
      await expect(allowNames).not.toBeChecked()
      await allowNames.focus()
      await desk.keyboard.press('Space')
      await expect(allowNames).toBeChecked()
      await expect(allowNames).toBeFocused()
      // Use Preview's B, ahead of any other controlled or on-air table
      // whose permissions can only be reduced from here.
      const allowB = desk
        .getByRole('checkbox', { name: 'May show name' })
        .nth(1)
      await allowB.click()
      await expect(allowB).toBeChecked()
      await take.click()
      await expect(obsLife).toHaveText(['20', '20'])

      // B's successful withdrawal must not retire A's failed request.
      const warning = desk.getByText(/Permission change unconfirmed/)
      await desk.route(
        f.url + '/api/mutation',
        (route) => {
          expect(
            (route.request().postDataJSON() as { path: string }).path,
          ).toBe('tournaments/broadcast:reviewAppearance')
          return route.abort()
        },
        { times: 1 },
      )
      const delayedTake = await holdViewer(desk, f.url)
      await take.click()
      await delayedTake.sent
      await allowNames.click()
      await expect(warning).toContainText('Table 2 · A · name')
      await delayedTake.release()
      await expect(
        desk
          .getByRole('alert')
          .filter({ hasText: /^Could not confirm the change/ }),
      ).toBeVisible()
      await expect(desk.getByText(/Take paused/)).toBeVisible()
      await expect(take).toBeDisabled()
      await expect(clear).toBeEnabled()
      expect(await canUnload(desk)).toBe(false)
      // Moving between the ordinary tournament tabs must not discard a
      // failed withdrawal, even though leaving discards a writer claim.
      await pairings.click()
      await expect(desk).toHaveURL(/\/pairings$/)
      await desk.getByRole('link', { name: 'Broadcast', exact: true }).click()
      await expect(desk).toHaveURL(broadcastPath)
      await expect(warning).toContainText('Table 2 · A · name')
      await expect(take).toBeDisabled()
      expect(await canUnload(desk)).toBe(false)
      await allowB.focus()
      await desk.keyboard.press('Space')
      await expect(allowB).not.toBeChecked()
      await expect(allowB).toBeFocused()
      await expect(warning).toContainText('Table 2 · A · name')
      await expect(allowNames).toBeChecked()
      await expect(take).toBeDisabled()
      await desk.getByRole('checkbox', { name: 'Display A’s name' }).click()
      await expect(take).toBeEnabled()
      await take.click()
      await expect(obsLife).toHaveText(['20', '20'])
      await expect(obs.locator('.pp-bug-name').first()).toHaveText('Player A')
      await expect(warning).toBeVisible()

      // The permission change commits, but HTTP acknowledgement is lost.
      // A later revision showing this exact withdrawal retires the warning.
      await loseMutation(desk, f.url)
      await allowNames.click()
      await expect(allowNames).not.toBeChecked()
      await expect(obs.locator('.pp-bug')).toHaveCount(0)
      await expect(
        desk.getByText(/Wait for confirmation before leaving/),
      ).toHaveCount(0)
      await expect(desk.getByText(/Permission change unconfirmed/)).toHaveCount(
        0,
      )
      expect(await canUnload(desk)).toBe(true)
      await allowNames.click()
      await expect(allowNames).toBeChecked()
      await take.click()
      await expect(obsLife).toHaveText(['20', '20'])

      await output.offline(true)
      await expect(obs.locator('.pp-bug')).toHaveCount(0)
      await clear.click()
      await expect(live).toContainText('Output is clear')
      await output.offline(false)
      await expect.poll(output.firstRecoveryKind).toBe('blank')
      await expect(obs.locator('.pp-bug')).toHaveCount(0)
      await take.click()
      await expect(obsLife).toHaveText(['20', '20'])

      // Operate the second pairing through a full solo desk match, then
      // publish its separately recorded official score on the original URL.
      await button(desk, 'Take over at desk').click()
      await button(desk, 'Take over').click()
      await expect(button(desk, 'Correct totals')).toBeVisible()
      const loseB = desk.getByRole('button', { name: /^Remove life from B ·/ })
      const winA = desk.getByRole('button', { name: /^Game won by A ·/ })
      await expect(games).toHaveText(['0 games won', '0 games won'])
      await loseB.click()
      await expect(obsLife).toHaveText(['20', '19'])
      await winA.click()
      await button(desk, 'Confirm win').click()
      await expect(games).toHaveText(['1 game won', '0 games won'])
      await expect(obsLife).toHaveText(['20', '20'])

      // This time the desk keeps the match on air and changes the score.
      // Reconnect to the saved totals without another Take.
      await output.offline(true)
      await expect(obs.locator('.pp-bug')).toHaveCount(0)
      await loseB.click()
      await expect(live.locator('.pp-bug-life')).toHaveText(['20', '19'])
      await output.offline(false)
      await expect.poll(output.firstRecoveryKind).toBe('match')
      await expect(obsLife).toHaveText(['20', '19'])
      await expect(games).toHaveText(['1 game won', '0 games won'])
      await winA.click()
      await button(desk, 'Confirm win').click()
      await expect(games).toHaveText(['2 games won', '0 games won'])
      await expect(obsLife).toHaveText(['20', '19'])
      await expect(loseB).toBeDisabled()
      await expect(button(desk, 'Preview result')).toHaveCount(0)
      await f.record(2, 0)
      await expect(button(desk, 'Correct totals')).toHaveCount(0)
      await button(desk, 'Preview result').click()
      await expect(preview.locator('.pp-bug-score')).toHaveText('2 – 0')
      await expect(obsLife).toHaveText(['20', '19'])
      await take.click()
      const recap = obs.locator('.pp-bug-score')
      await expect(recap).toHaveText('2 – 0')
      expect(obs.url() === url).toBe(true)

      // Rotating the URL clears the output but keeps permissions. A
      // withdrawal sent against the old URL must still warn on refusal.
      const rotating = await holdViewer(desk, f.url)
      await allowNames.click()
      await rotating.sent
      await f.rotate()
      await expect(live).toContainText('Output is clear')
      await rotating.release()
      await expect(
        desk.getByText(/Permission change unconfirmed/),
      ).toBeVisible()
      await expect(allowNames).toBeChecked()
      await expect(take).toBeDisabled()
      await button(desk, 'Permission rechecked').click()
      const rotated = await sourceURL(desk)
      expect(rotated !== url).toBe(true)
      await obs.goto(rotated)
      await take.click()
      await expect(recap).toHaveText('2 – 0')

      // Withdrawing consent blanks the output even with a different draft.
      await button(desk, 'Test signal').click()
      await expect(preview).toContainText('Alex Rivers')
      await button(desk, 'Reviewed tables').click()
      const history = desk.getByRole('dialog')
      const withdrawal = history
        .getByRole('listitem')
        .filter({
          has: desk.getByRole('heading', { name: /Table 2$/ }),
        })
        .getByRole('checkbox', { name: 'Willing to appear' })
        .first()
      await expect(withdrawal).toBeChecked()
      await desk.route(f.url + '/api/query', (route) => route.abort(), {
        times: 1,
      })
      await withdrawal.click()
      await expect(
        history.getByText(/Permission change unconfirmed/),
      ).toBeVisible()
      await desk.keyboard.press('Escape')
      await expect(history).toHaveCount(0)
      await expect(
        desk.getByText(/Permission change unconfirmed/),
      ).toBeVisible()
      await expect(recap).toHaveText('2 – 0')
      await expect(take).toBeEnabled() // The unrelated test signal is safe.
      await button(desk, 'Reviewed tables').click()
      const pending = await holdViewer(desk, f.url)
      await withdrawal.click()
      await pending.sent
      await button(desk, 'Older').click()
      await expect(withdrawal).toHaveCount(0)
      await desk.keyboard.press('Escape')
      await expect(history).toHaveCount(0)
      await pending.release()
      await expect(desk.getByText(/Permission change unconfirmed/)).toHaveCount(
        0,
      )
      await expect(obs.locator('.pp-bug')).toHaveCount(0)
      await take.click()
      await expect(obsLife).toHaveText(['17', '9'])

      await button(desk, 'OBS setup').click()
      await button(desk, 'Rotate URL').click()
      await desk
        .getByRole('alertdialog')
        .getByRole('button', { name: 'Rotate URL' })
        .click()
      await expect(obs.locator('.pp-bug')).toHaveCount(0)
      await expect(desk.getByRole('dialog')).toHaveCount(0)
      const replacement = await sourceURL(desk)
      expect(replacement !== rotated && replacement !== url).toBe(true)
      await take.click()
      await expect(live).toContainText('Alex Rivers')
      await obs.reload()
      await expect(obs.locator('.pp-bug')).toHaveCount(0)
      await obs.goto(replacement)
      await expect(obsLife).toHaveText(['17', '9'])
      await button(desk, 'OBS setup').click()
      await button(desk, 'Disable broadcast').click()
      await button(desk, 'Disable').click()
      await expect(button(desk, 'Enable broadcast')).toBeVisible()
      await expect(obs.locator('.pp-bug')).toHaveCount(0)
      await switchViewer(desk, null)
      await expect(button(desk, 'Sign in to the producer desk')).toBeVisible()
      await expect(button(desk, 'OBS setup')).toHaveCount(0)
      await switchViewer(desk, f.owner)
      await expect(button(desk, 'Enable broadcast')).toBeVisible()
      const roster = origin + '/admin/tournaments/' + f.rosterCode
      await desk.goto(roster + '/broadcast')
      await expect(desk).toHaveURL(roster)
      await expect(desk.getByRole('link', { name: 'Broadcast' })).toHaveCount(0)
      await expect(button(desk, 'Enable broadcast')).toHaveCount(0)
      expect(crew.failures).toEqual([])
    } finally {
      await crew.close()
    }
  })
})
