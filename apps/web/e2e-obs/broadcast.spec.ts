import { expect, test } from '@playwright/test'

const path = '/build/obs/index.html'
const sourceKey = 'X'.repeat(32)

test('only subscribes to the anonymous graphic, even on refresh', async ({
  page,
  baseURL,
}) => {
  let warmed = false
  await page.addInitScript(() => {
    Object.defineProperty(crypto, 'randomUUID', { value: undefined })
  })
  const blocked: Array<string> = []
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('.woff2')) warmed = true
    if (url.pathname === '/build/obs/missing.png') return route.abort()
    if (
      url.origin === baseURL &&
      url.pathname.startsWith('/build/obs/') &&
      !url.href.includes(sourceKey)
    )
      return route.continue()
    blocked.push(url.hostname)
    return route.abort()
  })

  // Exercise the shipped Convex client. Substitute only the remote socket
  // so neither the fixture data nor a bypass can appear in the deployed page.
  let subscriptions = 0
  let disconnect: () => Promise<void>
  const nonces = new Set<string>()
  let send: ((value: unknown) => void) | undefined
  await page.routeWebSocket(/.*/, (ws) => {
    let version = { querySet: 0, ts: 'AAAAAAAAAAA=', identity: 0 }
    let tick = 0
    disconnect = () => ws.close({ code: 1011, reason: 'fixture' })
    ws.onMessage((raw) => {
      const msg = JSON.parse(String(raw))
      if (msg.type === 'Connect' || msg.type === 'Event') return
      expect(msg.type).toBe('ModifyQuerySet')
      if (!msg.modifications.length || msg.modifications[0].type === 'Remove')
        return
      expect(msg.modifications).toHaveLength(1)
      const query = msg.modifications[0]
      expect(query.udfPath).toBe('tournaments/broadcast:source')
      expect(query.args).toEqual([{ sourceKey, nonce: expect.any(String) }])
      nonces.add(query.args[0].nonce)
      subscriptions++
      send = (value) => {
        const ts = Buffer.alloc(8)
        ts.writeUInt32LE(++tick)
        const endVersion = {
          ...version,
          ts: ts.toString('base64'),
          querySet: msg.newVersion,
        }
        ws.send(
          JSON.stringify({
            type: 'Transition',
            startVersion: version,
            endVersion,
            modifications: [
              {
                type: 'QueryUpdated',
                queryId: query.queryId,
                value,
                logLines: [],
                journal: null,
              },
            ],
          }),
        )
        version = endVersion
      }
    })
  })
  const output = page.locator('#output')
  await page.goto(path)
  await expect(output).toBeEmpty()
  await expect(page.locator('body')).toHaveCSS(
    'background-color',
    'rgba(0, 0, 0, 0)',
  )
  await expect.poll(() => warmed).toBe(true)
  expect(subscriptions).toBe(0)
  await page.goto(path + '#' + sourceKey)
  await expect.poll(() => subscriptions).toBe(1)
  await expect(output).toBeEmpty()
  send!({ kind: 'test' })
  await expect(output).toContainText('Test signal')
  await page.locator('.pp-bug-bar').screenshot({
    path: test.info().outputPath('test.png'),
    omitBackground: true,
  })
  await page.reload()
  await expect.poll(() => subscriptions).toBe(2)
  await expect(output).toBeEmpty()
  const common = {
    event: 'Open invitational',
    round: 'Round 12',
    table: 14,
    theme: { palette: 'mint' as const },
  }
  const name = '李雨 • Renée Vandeprés ' + 'Ångström'.repeat(6)
  for (const width of [1920, 1280]) {
    await page.setViewportSize({ width, height: (width * 9) / 16 })
    send!({
      kind: 'match',
      ...common,
      left: { name, life: -999, wins: 0 },
      right: { name, life: 999, wins: 1 },
      bestOf: 3,
      draws: 1,
      clock: { kind: 'paused', remainingMs: -3_786_000 },
    })
    await expect(output).toContainText('+1:03:06')
    await page.evaluate(() => document.fonts.ready)
    await page.locator('.pp-bug-bar').screenshot({
      path: test.info().outputPath(width + '.png'),
      omitBackground: true,
    })
    expect(
      await page
        .locator(
          '.pp-bug-banner, .pp-bug-board, .pp-bug-side, .pp-bug-life, .pp-bug-center',
        )
        .evaluateAll((nodes) =>
          nodes.map((node) => node.scrollWidth - node.clientWidth),
        ),
    ).toEqual([0, 0, 0, 0, 0, 0, 0])
    send!({
      kind: 'match',
      ...common,
      theme: { palette: 'sunset', logoUrl: './missing.png' },
      left: { name: 'Player A', life: -10_000, wins: 0 },
      right: { name: 'Player B', life: 20, wins: 0 },
      bestOf: 3,
      draws: 0,
    })
    await expect(output).toContainText('Player A')
    await expect(output.locator('img')).toHaveCount(1)
    await expect(output.locator('img')).toBeHidden()
    expect(
      await output
        .locator('.pp-bug-life')
        .first()
        .evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBe(0)
    send!({
      kind: 'match',
      ...common,
      bestOf: 3,
      draws: 0,
      left: { name: 'Player A', life: Number.MIN_SAFE_INTEGER, wins: 0 },
      right: { name: 'Player B', life: Number.MAX_SAFE_INTEGER, wins: 0 },
    })
    await expect(output.locator('.pp-bug-life')).toHaveText([
      String(Number.MIN_SAFE_INTEGER),
      String(Number.MAX_SAFE_INTEGER),
    ])
    expect(
      await output
        .locator('.pp-bug-life')
        .evaluateAll((nodes) =>
          nodes.map((node) => node.scrollWidth - node.clientWidth),
        ),
    ).toEqual([0, 0])
    send!({
      kind: 'result',
      ...common,
      left: 'Player A',
      right: 'Player B',
      outcome: { kind: 'complete' },
    })
    await expect(output).toContainText('Match complete')
    await expect(output).not.toContainText('999')
    send!({
      kind: 'result',
      ...common,
      left: 'Player A',
      right: 'Player B',
      outcome: { kind: 'played', leftWins: 1, rightWins: 2, draws: 2 },
    })
    await expect(output).toContainText('Final • 2 draws')
    expect(
      await output
        .locator('.pp-bug-center')
        .evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBe(0)
  }
  const player = { name: 'Private', life: 12, wins: 1 }
  for (const invalid of [
    {
      kind: 'match',
      ...common,
      left: player,
      right: player,
      bestOf: 3,
      draws: -1,
    },
    {
      kind: 'result',
      ...common,
      left: player,
      right: player,
      outcome: { kind: 'complete' },
    },
    { kind: 'mystery', ...common, left: player, right: player },
    {
      kind: 'result',
      ...common,
      left: 'Lee',
      right: 'Sam',
      outcome: { kind: 'complete', note: 'internal' },
    },
  ]) {
    send!({ kind: 'test' })
    await expect(output).toContainText('Test signal')
    send!(invalid)
    await expect(output).toBeEmpty()
  }
  send!({ kind: 'blank' })
  await expect(output).toBeEmpty()
  expect(blocked).toEqual([])
  send!({ kind: 'test' })
  await expect(output).toContainText('Test signal')
  await disconnect!()
  await expect.poll(() => subscriptions).toBe(3)
  await expect(output).toBeEmpty()
  expect(nonces.size).toBe(3)
  send!({ kind: 'test' })
  await expect(output).toContainText('Test signal')
  await page.route('**/*.css', (route) => route.abort())
  await page.reload()
  await expect.poll(() => subscriptions).toBe(4)
  send!({ kind: 'test' })
  await expect(output).toContainText('Test signal')
  await expect(output.locator('.pp-bug')).toBeHidden()
  expect(subscriptions).toBe(4)
  expect(await page.context().cookies()).toEqual([])
})
