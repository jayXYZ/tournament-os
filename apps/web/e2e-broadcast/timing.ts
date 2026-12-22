import { expect } from '@playwright/test'
import type { Page, Request } from '@playwright/test'

// Loopback only. The pages share a monotonic time base on one workstation.
// The second animation frame estimates when the browser could render the change.
export async function measureLife(phone: Page, output: Page) {
  const controls = ['Remove life from', 'Add life to'].map((verb) =>
    phone.getByRole('button', { name: verb + ' A · Player A', exact: true }),
  )
  const deltas: Array<number> = []
  const commands = new Set<string>()
  let revision: number | undefined
  let requests = 0
  const observation = (req: Request) =>
    req.url().endsWith('/api/mutation') &&
    (req.postDataJSON() as { path: string }).path ===
      'tournaments/broadcast:observe'
  const count = (req: Request) => {
    if (observation(req)) requests++
  }
  phone.on('request', count)
  try {
    for (let i = 0; i < 100; i++) {
      const expected = i % 2 ? '20' : '19'
      await output.evaluate((goal) => {
        performance.clearMarks('life-visible')
        const observer = new MutationObserver(() => {
          const totals = document.querySelectorAll('.pp-bug-life')
          if (
            totals.length !== 2 ||
            totals[0].textContent !== goal ||
            totals[1].textContent !== '20'
          )
            return
          observer.disconnect()
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              performance.mark('life-visible')
            }),
          )
        })
        observer.observe(document.body, {
          characterData: true,
          childList: true,
          subtree: true,
        })
      }, expected)
      await phone.evaluate(() => {
        performance.clearMarks('life-tap')
        document.addEventListener('click', () => performance.mark('life-tap'), {
          capture: true,
          once: true,
        })
      })
      const [response] = await Promise.all([
        phone.waitForResponse((res) => observation(res.request())),
        controls[i % 2].click(),
      ])
      const ack = (await response.json()) as {
        status: string
        value: { commandId: string; observationRevision: number }
      }
      const sent = response.request().postDataJSON() as {
        args: [{ commandId: string; observationRevision: number }]
      }
      expect(ack.status).toBe('success')
      expect(ack.value.commandId).toBe(sent.args[0].commandId)
      expect(ack.value.observationRevision).toBe(
        sent.args[0].observationRevision + 1,
      )
      expect(ack.value.commandId).toBeTruthy()
      commands.add(ack.value.commandId)
      if (revision !== undefined)
        expect(ack.value.observationRevision).toBe(revision + 1)
      revision = ack.value.observationRevision
      await output.waitForFunction(
        () => performance.getEntriesByName('life-visible').length,
      )
      await expect(output.locator('.pp-bug-life')).toHaveText([expected, '20'])
      await phone
        .getByText(/^Synced/)
        .first()
        .waitFor()
      const start = await phone.evaluate(
        () =>
          performance.timeOrigin +
          performance.getEntriesByName('life-tap')[0].startTime,
      )
      const end = await output.evaluate(
        () =>
          performance.timeOrigin +
          performance.getEntriesByName('life-visible')[0].startTime,
      )
      expect(end).toBeGreaterThan(start)
      deltas.push(end - start)
    }
  } finally {
    phone.off('request', count)
  }
  expect(requests).toBe(100)
  expect(commands.size).toBe(100)
  deltas.sort((a, b) => a - b)
  const withinTarget = deltas.filter((ms) => ms <= 1000).length
  console.info('Loopback life changes (ms)', {
    acknowledged: commands.size,
    withinTarget,
    median: Math.round((deltas[49] + deltas[50]) / 2),
    p95: Math.round(deltas[94]),
    max: Math.round(deltas[99]),
  })
  expect(withinTarget).toBeGreaterThanOrEqual(95)
}
