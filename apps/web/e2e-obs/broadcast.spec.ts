import { expect, test } from '@playwright/test'
import type { Graphic } from '../src/components/broadcast/graphic/broadcast-graphic'

const path = '/build/obs/index.html'
const sourceKey = 'X'.repeat(32)

test('only subscribes to the anonymous graphic, even on refresh', async ({
  page,
  baseURL,
}) => {
  const blocked: Array<string> = []
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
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
  let send: ((value: Graphic) => void) | undefined
  await page.routeWebSocket(/.*/, (ws) => {
    let version = { querySet: 0, ts: 'AAAAAAAAAAA=', identity: 0 }
    let tick = 0
    ws.onMessage((raw) => {
      const msg = JSON.parse(String(raw))
      if (msg.type === 'Connect' || msg.type === 'Event') return
      expect(msg.type).toBe('ModifyQuerySet')
      expect(msg.modifications).toHaveLength(1)
      const query = msg.modifications[0]
      expect(query.udfPath).toBe('tournaments/broadcast:source')
      expect(query.args).toEqual([{ sourceKey, nonce: expect.any(String) }])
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
  expect(subscriptions).toBe(0)
  await page.goto(path + '#' + sourceKey)
  await expect.poll(() => subscriptions).toBe(1)
  await expect(output).toBeEmpty()
  send!({ kind: 'test' })
  await expect(output).toContainText('Test signal')
  await page
    .locator('.pp-bug-bar')
    .screenshot({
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
    await page
      .locator('.pp-bug-bar')
      .screenshot({
        path: test.info().outputPath(width + '.png'),
        omitBackground: true,
      })
    expect(
      await page
        .locator('.pp-bug-board, .pp-bug-side, .pp-bug-life, .pp-bug-center')
        .evaluateAll((nodes) =>
          nodes.map((node) => node.scrollWidth - node.clientWidth),
        ),
    ).toEqual([0, 0, 0, 0, 0, 0])
    send!({
      kind: 'result',
      ...common,
      left: 'Player A',
      right: 'Player B',
      outcome: { kind: 'complete' },
    })
    await expect(output).toContainText('Match complete')
    await expect(output).not.toContainText('999')
  }
  send!({ kind: 'blank' })
  await expect(output).toBeEmpty()
  expect(blocked).toEqual([])
  expect(subscriptions).toBe(2)
  expect(await page.context().cookies()).toEqual([])
})
