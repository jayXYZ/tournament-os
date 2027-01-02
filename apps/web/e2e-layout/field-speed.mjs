// Time the real Standings and Pairings pages with a large field: how long the
// rows take to show, how many elements they add and how long each key takes.
// Every answer is synthetic and every request is fulfilled in memory, so the
// numbers leave out the server, the network and hydration of server HTML.
import assert from 'node:assert/strict'
import { loadavg } from 'node:os'
import { parseArgs } from 'node:util'
import { chromium } from '@playwright/test'
import { quantiles } from '../../../scripts/field-size/usage.mjs'
import {
  fieldAnswers,
  latencies,
  median,
  playerName,
} from '../../../scripts/field-size/pages.mjs'
import { launch, serve } from './harness.mjs'

const { values } = parseArgs({
  options: {
    size: { type: 'string', default: '2048' },
    runs: { type: 'string', default: '5' },
    // CPU slowdown. 4 stands in for a mid-range phone on a fast laptop.
    cpu: { type: 'string', default: '4' },
  },
})
const size = Number(values.size)
const runs = Number(values.runs)
const rate = Number(values.cpu)
assert([128, 2048].includes(size))
assert(Number.isInteger(runs) && runs >= 1 && runs <= 20)
assert(rate >= 1 && rate <= 20)

const phone = { width: 390, height: 844 }
const desk = { width: 1280, height: 800 }
const table = 'tbody tr'
// The organizer tables page their rows. The public lists mount them all, so
// browser Find and screen readers reach every player.
const pages = {
  'public pairings': {
    path: '/tournaments/LOCAL',
    viewport: phone,
    rows: '[role=tabpanel] [role=listitem]',
    shown: (players) => players / 2,
    search: 'Find a player',
  },
  'public standings': {
    path: '/tournaments/LOCAL',
    viewport: phone,
    tab: 'Standings',
    rows: 'ol[aria-label="Standings by rank"] > li',
    shown: (players) => players,
  },
  'organizer pairings': {
    path: '/admin/tournaments/LOCAL/pairings',
    viewport: desk,
    rows: table,
    shown: (players) => Math.min(players / 2, 25),
    search: /Search/,
  },
  'organizer standings': {
    path: '/admin/tournaments/LOCAL/standings',
    viewport: desk,
    rows: table,
    shown: (players) => Math.min(players, 25),
    search: /Search/,
  },
}

// Runs in the page before the application, so it sees the first frame that has
// the rows. Asking from here later would time the question as well.
function observe({ answers, rows, count, fromPress }) {
  window.fieldAnswers = answers
  const events = []
  const observer = new PerformanceObserver((list) =>
    events.push(...list.getEntries()),
  )
  observer.observe({ type: 'event', durationThreshold: 16 })
  const frame = () =>
    new Promise((done) => requestAnimationFrame(() => setTimeout(done)))
  const { promise, resolve } = Promise.withResolvers()
  // Checks before each paint. The rows found there are in that frame, and the
  // timer runs once it has been handed over.
  const watch = (start) => {
    const check = () => {
      if (document.querySelectorAll(rows).length !== count)
        return requestAnimationFrame(check)
      setTimeout(() => resolve(performance.now() - start()))
    }
    requestAnimationFrame(check)
  }
  if (fromPress)
    // Tabs switch when the button goes down, before there is a click.
    addEventListener('pointerdown', (event) => watch(() => event.timeStamp), {
      capture: true,
      once: true,
    })
  else
    watch(
      () =>
        performance
          .getEntriesByType('resource')
          .find((entry) => entry.name.endsWith('/main.js')).responseEnd,
    )
  window.probe = {
    frame,
    shown: promise,
    async take() {
      await frame()
      // The browser queues an entry after the frame that ended it.
      await new Promise((done) => setTimeout(done, 100))
      events.push(...observer.takeRecords())
      return events
        .splice(0)
        .map(({ interactionId, duration }) => ({ interactionId, duration }))
    },
  }
}

async function measure(browser, page, players) {
  const context = await browser.newContext({ viewport: page.viewport })
  try {
    const tab = await context.newPage()
    const errors = []
    tab.on('pageerror', (error) => errors.push(error))
    await tab.route('**/*', serve)
    await tab.addInitScript(observe, {
      answers: fieldAnswers(players),
      rows: page.rows,
      count: page.shown(players),
      fromPress: !!page.tab,
    })
    const session = await context.newCDPSession(tab)
    await session.send('Emulation.setCPUThrottlingRate', { rate })
    await tab.goto('https://layout.test' + page.path)
    if (page.tab) await tab.getByRole('tab', { name: page.tab }).click()
    // Waits for the rows with the page's own time limit.
    const expectRows = (count) =>
      tab.waitForFunction(
        ([rows, wanted]) => document.querySelectorAll(rows).length === wanted,
        [page.rows, count],
      )
    await expectRows(page.shown(players))
    const shownMs = await tab.evaluate(() => window.probe.shown)
    const counted = await tab.evaluate(
      (rows) => ({
        rows: document.querySelectorAll(rows).length,
        elements: document.querySelectorAll('*').length,
      }),
      page.rows,
    )
    await tab.evaluate(() => window.probe.take())

    const press = async (keys) => {
      for (const key of keys) {
        await tab.keyboard.press(key)
        await tab.evaluate(() => window.probe.frame())
      }
      return latencies(
        await tab.evaluate(() => window.probe.take()),
        keys.length,
      )
    }
    let keys
    if (page.search) {
      const box = tab.getByPlaceholder(page.search)
      await box.focus()
      // The last player. Every row still matches until the digits, which do
      // the filtering, so the two are timed apart.
      const name = playerName(players - 1)
      const [words, digits] = name.split(/(?=\d{4}$)/)
      const type = await press([...words].map((c) => (c === ' ' ? 'Space' : c)))
      const filter = await press([...digits])
      assert.equal(await box.inputValue(), name)
      // The public list can follow a frame or more after the typed letter.
      await expectRows(1)
      // An empty table also has one row, which says so.
      assert((await tab.locator(page.rows).innerText()).includes(name))
      await box.selectText()
      await tab.evaluate(() => window.probe.take())
      // Clearing the box brings every row back at once.
      const clear = await press(['Backspace'])
      await expectRows(counted.rows)
      keys = { type, filter, clear }
    } else {
      await tab
        .locator(page.rows + ' button')
        .first()
        .focus()
      keys = {
        move: await press([
          'ArrowDown',
          'ArrowDown',
          'PageDown',
          'End',
          'Home',
        ]),
        open: await press(['Enter']),
      }
      assert.equal(
        await tab.locator(page.rows + ' [aria-expanded=true]').count(),
        1,
      )
    }
    assert.deepEqual(errors, [])
    return { shownMs, ...counted, keys }
  } finally {
    await context.close()
  }
}

const browser = await launch(chromium)
try {
  const before = loadavg()[0]
  const mounts = {}
  const inputs = {}
  for (const [name, page] of Object.entries(pages)) {
    // A small field on the same page shows what the page costs without rows.
    for (const players of [16, size]) {
      const samples = []
      for (let run = 0; run < runs; run++)
        samples.push(await measure(browser, page, players))
      const [first] = samples
      for (const sample of samples) {
        assert.equal(sample.rows, first.rows)
        assert.equal(sample.elements, first.elements)
      }
      const shown = samples.map((sample) => sample.shownMs)
      const label = `${name}, ${players}`
      mounts[label] = {
        rows: first.rows,
        elements: first.elements,
        'median ms': Math.round(median(shown)),
        'slowest ms': Math.round(Math.max(...shown)),
      }
      for (const kind of Object.keys(first.keys))
        inputs[`${label}, ${kind}`] = {
          keys: first.keys[kind].length * runs,
          ...quantiles(samples.flatMap((sample) => sample.keys[kind])),
        }
    }
  }
  console.log('rows shown')
  console.table(mounts)
  console.log('key to next paint, ms (16 means 16 or less)')
  console.table(inputs)
  console.log('verified', {
    size,
    runs,
    cpu: rate,
    browser: browser.version(),
    load: before.toFixed(1) + ' to ' + loadavg()[0].toFixed(1),
  })
} finally {
  await browser.close()
}
