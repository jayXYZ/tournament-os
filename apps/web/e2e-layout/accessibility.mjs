import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { chromium } from '@playwright/test'
import { resize, serve } from './harness.mjs'
import { sample } from './sample.mjs'

const axePath = createRequire(import.meta.url).resolve('axe-core')
const organizer = '/admin/tournaments/LOCAL'
const player = '/tournaments/LOCAL'
const cases = [
  [organizer, 'QR code', 'button', 'Enter result for table 7'],
  [
    organizer + '/registrations',
    'Casey Player',
    'searchbox',
    'Search name or #tag',
  ],
  [
    organizer + '/registrations?roster',
    'Waitlist ticket 9',
    'searchbox',
    'Search name or #tag',
  ],
  [
    organizer + '/standings?review',
    'Review standings',
    'searchbox',
    'Search players',
  ],
  [organizer + '/pairings?unpaired', 'Pair player', 'button', 'Pair player'],
  [
    organizer + '/pairings?ready',
    'Hold to complete',
    'button',
    'Hold to complete round and post standings',
  ],
  [organizer + '/settings', 'Phase settings', 'spinbutton', 'Starting table'],
  [player, 'Avery Player', 'searchbox', 'Find a player'],
  [player + '/play', 'Report result', 'button', 'Report result'],
  [player + '/decklist', 'Submit decklist', 'textbox', 'Deck name'],
  [
    player + '/decklist?closed',
    'Submission is closed',
    'link',
    'Fan Content Policy',
  ],
]

async function scan() {
  const { violations, incomplete, passes } = await window.axe.run({
    runOnly: {
      type: 'tag',
      values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    },
    // This rule is off by default, even with the WCAG 2.2 tag.
    rules: { 'target-size': { enabled: true } },
  })
  return {
    failures: violations.flatMap((r) =>
      r.nodes.map((n) => r.id + ' ' + n.target + ' ' + n.failureSummary),
    ),
    review: incomplete.flatMap((r) =>
      r.nodes.map((n) => r.id + ' ' + n.target),
    ),
    targets: passes.find((r) => r.id === 'target-size')?.nodes.length,
    contrast: passes.find((r) => r.id === 'color-contrast')?.nodes.length,
  }
}

async function audit(page, id) {
  // Sample the settled theme and controls, not mid-transition colors.
  await page.evaluate(() =>
    Promise.allSettled(
      document
        .getAnimations()
        .filter((a) => a instanceof CSSTransition)
        .map((a) => a.finished),
    ),
  )
  const { failures, review, targets, contrast } = await page.evaluate(scan)
  console.log(id, { targets, contrast, review })
  assert.equal(failures.length, 0, failures.join('\n'))
  assert(targets && contrast, 'Missing target or contrast checks')
}

async function tree(session) {
  const { nodes } = await session.send('Accessibility.getFullAXTree')
  return (role, name) => {
    const node = nodes.find(
      (n) =>
        !n.ignored &&
        n.role.value === role &&
        (name instanceof RegExp
          ? name.test(n.name.value)
          : name === undefined || n.name.value === name),
    )
    assert(node, 'Missing ' + role + ' ' + (name ?? ''))
    return node
  }
}

function property(node, name) {
  return node.properties.find((p) => p.name === name)?.value.value
}

async function tabTo(page, from, to) {
  await from.focus()
  await page.keyboard.press('Tab')
  assert(
    await to.evaluate((el) => {
      const style = getComputedStyle(el)
      const { x, y, width, height } = el.getBoundingClientRect()
      return (
        el.matches(':focus-visible') &&
        parseFloat(style.outlineWidth) >= 2 &&
        el.contains(document.elementFromPoint(x + width / 2, y + height / 2))
      )
    }),
    'Expected visible, unobscured keyboard focus on ' + to,
  )
  const outline = await to.evaluate(sample, 'outline')
  assert(outline.ratio >= 3, JSON.stringify(outline))
  console.log('Focus', outline.ratio.toFixed(2))
}

async function exercise(page, session, [path, , role, name], id) {
  const ax = await tree(session)
  ax(role, name)
  const key = page.getByRole(role, { name, exact: true })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const ratios = []
  // axe skips placeholders and can mark single-digit text as incomplete.
  for (const input of await page
    .locator('input:enabled:placeholder-shown:visible')
    .all()) {
    ratios.push(await input.evaluate(sample, '::placeholder'))
  }
  const roster = path.endsWith('/registrations?roster')
  if (roster) {
    ax('button', 'Download confirmed roster (CSV)')
    ax('button', 'Favorite Casey Player')
    await tabTo(page, button('Enroll player'), button('Add guest'))
  } else if (path.startsWith(organizer)) {
    ax('StaticText', 'Swiss, Round 3, Not started')
    ax('link', /^Round timer: open timer controls.*\d+:\d\d/)
    const round = page.getByRole('link', {
      name: /^Swiss, Round 2: .*view pairings$/,
    })
    ratios.push(await round.evaluate(sample))
  }
  if (
    roster ||
    path.endsWith('/registrations') ||
    path.endsWith('/standings?review') ||
    path.endsWith('/pairings?unpaired')
  ) {
    const filter = button('My favorites')
    const search = page.getByRole('searchbox')
    await tabTo(page, search, filter)
    await filter.press('Space')
    assert.equal(await filter.getAttribute('aria-pressed'), 'true')
    await audit(page, id + ' favorites')
    if (path.endsWith('/standings?review')) {
      const browse = button('Browse ranks')
      await tabTo(page, filter, browse)
      await page.keyboard.press('Enter')
      const dialog = page.getByRole('dialog', { name: 'My favorites by rank' })
      await dialog.waitFor()
      await audit(page, id + ' browse ranks')
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      assert(await browse.evaluate((el) => el === document.activeElement))
    }
    await filter.press('Enter')
    assert.equal(await filter.getAttribute('aria-pressed'), 'false')
  }
  if (roster || path.endsWith('/registrations')) {
    const trigger = button('Filter by status')
    await tabTo(page, button('My favorites'), trigger)
    await page.keyboard.press('Enter')
    const option = page.getByRole('checkbox', { name: 'Confirmed' })
    await option.click()
    await page.keyboard.press('Escape')
    await option.waitFor({ state: 'hidden' })
    const clear = button('Clear status filter')
    const { width, height } = await clear.boundingBox()
    assert(width >= 24 && height >= 24, 'Clear filter ' + width + '×' + height)
    await audit(page, id + ' filtered')
    await clear.press('Enter')
    assert(
      await trigger.evaluate((el) => el === document.activeElement),
      'Focus after clearing filter',
    )
  }
  if (path.endsWith('/settings')) {
    for (const label of ['Phase 1', 'Match structure', 'Rounds'])
      ax('combobox', label)
    await key.fill('0')
    await audit(page, id + ' invalid table')
    const invalid = await tree(session)
    assert.equal(property(invalid('alert'), 'live'), 'assertive')
    assert.equal(property(invalid(role, name), 'invalid'), 'true')
    assert.match(
      invalid(role, name).description?.value ?? '',
      /Enter a whole number from 1 to 9999/,
    )
    await key.fill('1')
    assert.equal(await page.getByRole('alert').count(), 0)
  }
  if (path === player) {
    ax('status', 'Awaiting result')
  }
  if (path.endsWith('/play')) {
    assert.equal(property(ax('status'), 'live'), 'polite')
  }
  if (path.endsWith('/decklist')) {
    ax('combobox', 'Add cards to maindeck')
    const previous = button('Use a previous decklist')
    await tabTo(page, key, previous)
    await tabTo(page, previous, button('Paste list'))
    await page.keyboard.press('Enter')
    const paste = page.getByRole('textbox', { name: 'Paste list' })
    await paste.fill('0 Island')
    await audit(page, id + ' invalid list')
    const invalid = (await tree(session))('textbox', 'Paste list')
    assert.equal(property(invalid, 'invalid'), 'true')
    assert.match(invalid.description?.value ?? '', /Line 1/)
    ratios.push(await page.getByText(/Line 1 ·/).evaluate(sample))
    await paste.fill('4 Island')
    assert.equal(await paste.getAttribute('aria-describedby'), null)
  }
  for (const color of ratios) assert(color.ratio >= 4.5, JSON.stringify(color))
  if (ratios.length)
    console.log(
      'Text',
      ratios.map((c) => c.ratio.toFixed(2)),
    )
}

const browser = await chromium.launch()
const errors = []
try {
  const page = await browser.newPage({
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(4500)
  await page.route('**/*', serve)
  page.on('pageerror', (e) => errors.push(page.url() + ' ' + e.message))
  const session = await page.context().newCDPSession(page)
  console.log('Chromium', browser.version())
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme })
    for (const size of [
      [390, 844, 59, 0, 34, 0],
      [1440, 900, 0, 0, 0, 0],
    ]) {
      for (const entry of cases) {
        const [path, label] = entry
        const id = [path, colorScheme, size[0]].join(' ')
        try {
          await page.goto('http://layout.test' + path)
          await page.waitForFunction(
            ([theme, text]) =>
              document.documentElement.classList.contains(theme) &&
              document.body?.innerText.includes(text),
            [colorScheme, label],
          )
          await resize(page, size)
          await page.addScriptTag({ path: axePath })
          await audit(page, id)
          await exercise(page, session, entry, id)
        } catch (error) {
          errors.push(id + ' ' + error.stack)
        }
      }
    }
  }
} finally {
  await browser.close()
}
assert.equal(errors.length, 0, errors.join('\n'))
