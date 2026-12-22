import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { chromium } from '@playwright/test'
import { resize, serve } from './harness.mjs'
import { checkText } from './text-contrast.mjs'
import { sample } from './sample.mjs'
import * as popups from './popups.mjs'
import { exerciseTabs, measureTabs } from './tab-contrast.mjs'

const axePath = createRequire(import.meta.url).resolve('axe-core')
const organizer = '/admin/tournaments/LOCAL'
const player = '/tournaments/LOCAL'
const publicTabs = [['Matches'], ['Standings']]
const deckTabs = [
  ['Maindeck ·', '0'],
  ['Sideboard ·', '0'],
]
const rosterActions = [
  ['Import CSV', 'Import entrants', 'Entrant CSV'],
  ['Invite by email', 'Invite by email', 'Prepare list'],
  ['Enroll player', 'Enroll a player', 'Email'],
  ['Add guest', 'Add a guest', 'Name'],
]
const browseRanks = [
  'Browse ranks',
  'My favorites by rank',
  'Rank 2 Player 2 1–0–0 3',
]
const scoringDialogs = [
  [
    'Game won by A · Avery Player',
    'Game won by A · Avery Player?',
    'Cancel',
    'alertdialog',
  ],
  [
    'Game won by B · Casey Player',
    'Game won by B · Casey Player?',
    'Cancel',
    'alertdialog',
  ],
  ['Undo game win', 'Undo game win?', 'Cancel', 'alertdialog'],
  ['Drawn game', 'Record a drawn game?', 'Cancel', 'alertdialog'],
]
const cases = [
  [
    organizer + '/broadcast?broadcast=active',
    'Correct totals',
    'button',
    'Take',
    [
      [
        'OBS setup',
        'OBS browser source',
        'Copy OBS URL',
        'dialog',
        [
          ['Rotate URL', 'Rotate the OBS URL?', 'Cancel', 'alertdialog'],
          ['Disable broadcast', 'Disable broadcast?', 'Cancel', 'alertdialog'],
        ],
      ],
      ['Enlarge Preview', 'Preview · Table 7', 'Close'],
      ['Enlarge On air', 'On air · Table 7', 'Close'],
      ['Choose table', 'Choose table', 'Table number or player'],
      ['Reviewed tables', 'Reviewed tables', 'Close'],
      ['Grant phone control', 'Grant control · Table 7', 'Una Helper'],
      ['Correct totals', 'Correct observed totals', 'A · Avery Player life'],
      ...scoringDialogs,
    ],
  ],
  [
    '/broadcast/controller/LOCAL?broadcast=active',
    'Check sides',
    'button',
    'Check sides',
    scoringDialogs,
  ],
  [
    '/broadcast/controller/LOCAL?broadcast=sides',
    'Who is on camera left?',
    'button',
    'A · Avery Player',
    [],
  ],
  [
    '/broadcast/controller/LOCAL?broadcast=recovery',
    'Totals checked',
    'button',
    'Totals checked',
    [],
  ],
  [
    organizer + '/broadcast',
    'OBS setup',
    'button',
    'Take',
    [
      ['OBS setup', 'OBS browser source', 'Copy OBS URL'],
      ['Enlarge Preview', 'Preview · Test signal', 'Close'],
      ['Enlarge On air', 'On air · Test signal', 'Close'],
      ['Choose table', 'Choose table', 'Table number or player'],
      ['Reviewed tables', 'Reviewed tables', 'Close'],
    ],
  ],
  [
    '/broadcast/controller/LOCAL',
    'Claim controller',
    'button',
    'Claim controller',
    [],
  ],
  [organizer, 'QR code', 'button', 'Enter result for table 7', popups.overview],
  [
    organizer + '/registrations',
    'Casey Player',
    'searchbox',
    'Search name or #tag',
    [popups.status],
  ],
  [
    organizer + '/pairings?unpaired',
    'Pair player',
    'button',
    'Pair player',
    popups.unpaired,
  ],
  [
    organizer + '/registrations?roster',
    'Waitlist ticket 9',
    'searchbox',
    'Search name or #tag',
    [popups.status, ...rosterActions],
  ],
  [
    organizer + '/standings?review',
    'Review standings',
    'searchbox',
    'Search players',
    [
      ['Review standings', 'Standings after round 1', 'Standings preview'],
      ['Export CSV', 'Export standings', 'Snapshot'],
      ['Print', 'Print preview', 'Sheet preview'],
    ],
  ],
  [
    organizer + '/pairings?ready',
    'Hold to complete',
    'button',
    'Hold to complete round and post standings',
    popups.ready,
  ],
  [
    organizer + '/settings',
    'Phase settings',
    'spinbutton',
    'Starting table',
    popups.settings,
  ],
  [
    organizer + '/settings?timer=idle',
    'Phase settings',
    'link',
    'Round timer: open timer controls, Not started 50:00',
    popups.settings,
  ],
  [
    organizer + '/settings?timer=paused',
    'Phase settings',
    'link',
    'Round timer: open timer controls, Paused 12:34',
    popups.settings,
  ],
  [player, 'Avery Player', 'searchbox', 'Find a player'],
  [player + '/play', 'Report result', 'button', 'Report result'],
  [player + '?conflict', 'Schedule conflict', 'searchbox', 'Find a player'],
  [player + '/play?conflict', 'Schedule conflict', 'button', 'Report result'],
  [player + '/decklist', 'Submit decklist', 'textbox', 'Deck name'],
  [
    player + '/decklist?closed',
    'Submission is closed',
    'link',
    'Fan Content Policy',
  ],
]

// Keep the known manual checks visible. New types, surfaces or higher
// totals need investigation before updating the recorded limits.
const remaining = new Map([
  ['aria-valid-attr-value', 44],
  ['color-contrast', 64],
])

// Two closed popup triggers in each of the eight additional timer scans.
const timerRemaining = new Map([['aria-valid-attr-value', 16]])

// Each extra favorites scan can only report its own named closed dialogs.
// Existing pages and timer checks keep their original budgets.
const extraScan = (controls) => ({
  controls,
  limits: new Map([['aria-valid-attr-value', controls.length]]),
})

async function scan(root) {
  const { violations, incomplete, passes } = await window.axe.run(
    root ?? document,
    {
      elementRef: true,
      runOnly: {
        type: 'tag',
        values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      },
      // This rule is off by default, even with the WCAG 2.2 tag.
      rules: { 'target-size': { enabled: true } },
    },
  )
  return {
    failures: violations.flatMap((r) =>
      r.nodes.map((n) => r.id + ' ' + n.target + ' ' + n.failureSummary),
    ),
    review: incomplete.flatMap((r) =>
      r.nodes.map(({ element, target }) => {
        const tab = element.closest('[role=tab]')
        let control
        if (
          r.id === 'aria-valid-attr-value' &&
          element.matches(
            'button[aria-controls][aria-haspopup="dialog"][aria-expanded="false"]',
          )
        ) {
          control =
            element.getAttribute('aria-label') ?? element.textContent.trim()
        }
        if (r.id === 'color-contrast' && tab) {
          const label = tab.firstChild.textContent.trim()
          if (element === tab) control = label
          else if (element.matches('.tabular-nums')) control = label + ' count'
        }
        return {
          rule: r.id,
          target: target.join(' '),
          control,
          behindDialog:
            !!document.querySelector('[role="dialog"]:focus-within') &&
            ((r.id === 'aria-hidden-focus' &&
              element.matches(
                'span[data-radix-focus-guard][aria-hidden="true"], [data-slot="sidebar-inset"][aria-hidden="true"], [data-slot="sidebar"][aria-hidden="true"]',
              )) ||
              (r.id === 'color-contrast' &&
                !!element.closest(
                  '[data-slot="sidebar"][aria-hidden="true"]',
                ))),
        }
      }),
    ),
    targets: passes.find((r) => r.id === 'target-size')?.nodes.length,
    contrast: passes.find((r) => r.id === 'color-contrast')?.nodes.length,
  }
}

async function audit(
  page,
  id,
  {
    controls = [],
    tabs = [],
    selected = 0,
    limits = remaining,
    modal = false,
  } = {},
) {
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
  // Preserve the aggregate caps and reject substitutions within a scan.
  const expected = new Set(controls.map(([name]) => name))
  for (const [label, count] of tabs) {
    expected.add(label)
    if (count !== undefined) expected.add(label + ' count')
  }
  for (const { rule, target, control, behindDialog } of review) {
    const left = limits.get(rule)
    assert(
      (modal ? behindDialog : expected.delete(control)) && left > 0,
      `Unexpected incomplete check: ${rule} ${target}`,
    )
    limits.set(rule, left - 1)
  }
  if (tabs.length) await measureTabs(page, tabs, selected)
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

async function checkOutline(surface) {
  assert(
    await surface.evaluate(
      (el) => parseFloat(getComputedStyle(el).outlineWidth) >= 2,
    ),
  )
  const outline = await surface.evaluate(sample, 'outline')
  assert(outline.ratio >= 3, JSON.stringify(outline))
  console.log('Focus', outline.ratio.toFixed(2))
}

async function tabTo(page, from, to) {
  await from.focus()
  // A grouped search input delegates its outline to the surrounding surface.
  await checkOutline(
    await from.evaluateHandle(
      (el) => el.closest('[data-slot=input-group]') ?? el,
    ),
  )
  await page.keyboard.press('Tab')
  assert(
    await to.evaluate((el) => {
      const { x, y, width, height } = el.getBoundingClientRect()
      return (
        el.matches(':focus-visible') &&
        el.contains(document.elementFromPoint(x + width / 2, y + height / 2))
      )
    }),
    'Expected visible, unobscured keyboard focus on ' + to,
  )
  await checkOutline(to)
}

async function exercise(page, session, [path, , role, name, controls], id) {
  const ax = await tree(session)
  ax(role, name)
  if (path.startsWith(organizer + '/settings')) ax('textbox', 'Event details')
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
    ax('button', 'Favorite Casey Player #reg')
    await tabTo(page, button('Enroll player'), button('Add guest'))
  } else if (path.startsWith(organizer + '/broadcast')) {
    ax('region', 'Preview')
    ax('region', 'On air')
    await tabTo(page, button('OBS setup'), key)
    await tabTo(page, key, button('Clear'))
    if (path.includes('?broadcast=active')) {
      await button('Correct totals').focus()
      for (let i = 0; i < 48; i++) {
        await page.keyboard.press('Shift+Tab')
        const { visible, target } = await page.evaluate(() => {
          const el = document.activeElement
          const { x, y, width, height } = el.getBoundingClientRect()
          return {
            target: el.getAttribute('aria-label') ?? el.textContent.trim(),
            visible: el.contains(
              document.elementFromPoint(x + width / 2, y + height / 2),
            ),
          }
        })
        assert(visible, 'Obscured desk control ' + target)
        if (target === 'Take') break
      }
      assert(await key.evaluate((el) => el.matches(':focus-visible')))
    }
    assert.equal(
      await page.getByRole('link', { name: /^Round timer:/ }).count(),
      0,
    )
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
    await checkOutline(filter)
    await audit(
      page,
      id + ' favorites',
      extraScan(
        path.endsWith('?review') ? [...controls, browseRanks] : controls,
      ),
    )
    async function auditRanks(dialog, count, label, activationKey) {
      const list = dialog.getByRole('list', { name: 'Standings by rank' })
      await list.waitFor()
      assert.equal(await list.getByRole('button').count(), count)
      const name = 'Rank 2 Player 2 1–0–0 3'
      const row = list.getByRole('button', { name, exact: true })
      assert.equal(await row.getAttribute('aria-expanded'), 'false')
      // Axe cannot determine whether Radix blocks the two focus guards and
      // the hidden page behind a modal. Check both directions in the browser.
      async function checkDialog(suffix) {
        await audit(page, id + ' ' + label + suffix, {
          modal: true,
          limits: new Map([
            ['aria-hidden-focus', page.viewportSize().width < 768 ? 3 : 4],
            ['color-contrast', page.viewportSize().width < 768 ? 0 : 7],
          ]),
        })
        for (const key of ['Tab', 'Shift+Tab']) {
          for (let n = 0; n < 5; n++) {
            await page.keyboard.press(key)
            assert(
              await dialog.evaluate((el) =>
                el.contains(document.activeElement),
              ),
              'Focus left ' + label,
            )
          }
        }
      }
      await checkDialog('')
      await row.press(activationKey)
      const expandedName = name + ' OMW 50.0% · GW 50.0% · OGW 50.0%'
      const expanded = list.getByRole('button', {
        name: expandedName,
        exact: true,
      })
      await checkOutline(expanded)
      const result = await dialog.evaluate(scan)
      assert.deepEqual(result.failures, [])
      assert.deepEqual(result.review, [])
      assert(result.targets && result.contrast)
      const node = (await tree(session))('button', expandedName)
      assert.equal(property(node, 'expanded'), true)
      assert.match(node.description.value, /record 1–0–0, 3 match points/)
      await checkDialog(' expanded')
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
    }
    if (path.endsWith('/standings?review')) {
      const browse = button('Browse ranks')
      await popups.checkPopup(page, browseRanks, scan)
      await tabTo(page, filter, browse)
      await page.keyboard.press('Enter')
      const dialog = page.getByRole('dialog', { name: 'My favorites by rank' })
      await dialog.waitFor()

      const first = button('Rank 2 Player 2 1–0–0 3')
      const close = dialog.getByRole('button', { name: 'Close' })
      await first.focus()
      await page.keyboard.press('Shift+Tab')
      assert(await close.evaluate((el) => el === document.activeElement))
      await page.keyboard.press('Tab')
      assert(await first.evaluate((el) => el === document.activeElement))
      await auditRanks(dialog, 12, 'browse ranks', 'Space')
      assert(await browse.evaluate((el) => el === document.activeElement))
      await search.fill('No such player')
      await browse.press('Enter')
      const empty = dialog.getByRole('status')
      await empty.focus()
      await checkOutline(empty)
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      assert(await browse.evaluate((el) => el === document.activeElement))
      await search.fill('')
    }
    await filter.press('Enter')
    assert.equal(await filter.getAttribute('aria-pressed'), 'false')
    if (path.endsWith('/standings?review')) {
      await button('Review standings').press('Enter')
      await auditRanks(
        page.getByRole('dialog', { name: 'Standings after round 1' }),
        24,
        'all ranks',
        'Enter',
      )
    }
  }
  if (roster || path.endsWith('/registrations')) {
    const star = button('Favorite Casey Player #reg')
    await star.focus()
    await checkOutline(star)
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
    await audit(
      page,
      id + ' filtered',
      roster
        ? extraScan([popups.filtered, ...rosterActions])
        : { controls: [popups.filtered] },
    )
    assert(
      await button('Status: Confirmed').evaluate(
        (el) => el === document.activeElement,
      ),
    )
    await popups.checkPopup(page, popups.filtered, scan)
    await page.keyboard.press('Tab')
    assert(await clear.evaluate((el) => el.matches(':focus-visible')))
    await checkOutline(clear)
    await page.keyboard.press('Enter')
    assert(
      await trigger.evaluate((el) => el === document.activeElement),
      'Focus after clearing filter',
    )
  }
  if (path.endsWith('/settings')) {
    for (const label of ['Phase 1', 'Match structure', 'Rounds'])
      ax('combobox', label)
    const visibility = page.getByRole('combobox', {
      name: 'Tournament visibility',
      exact: true,
    })
    await page.keyboard.press('Tab')
    await visibility.focus()
    await checkOutline(visibility)
    await key.fill('0')
    await audit(page, id + ' invalid table', {
      controls: popups.settings,
    })
    await checkOutline(key)
    const invalid = await tree(session)
    assert.equal(property(invalid('alert'), 'live'), 'assertive')
    assert.equal(property(invalid(role, name), 'invalid'), 'true')
    assert.match(
      invalid(role, name).description?.value ?? '',
      /Enter a whole number from 1 to 9999/,
    )
    for (const control of popups.settings)
      await popups.checkPopup(page, control, scan)
    await key.fill('1')
    assert.equal(await page.getByRole('alert').count(), 0)
  }
  if (path.endsWith('?conflict')) {
    ax('StaticText', /^Schedule conflict.*two events underway/)
    assert.equal(
      await page
        .getByRole('status')
        .filter({ hasText: 'Schedule conflict' })
        .count(),
      1,
    )
  }
  if (path === player) {
    ax('status', 'Awaiting result')
    assert.equal(
      await page
        .getByRole('status', { name: 'Awaiting result' })
        .getAttribute('aria-live'),
      'off',
    )
  }
  if (path.endsWith('/play')) {
    // The atomic pairing announcer is unnamed. Score slips have named statuses.
    const announcer = page.getByRole('status', { name: '', exact: true })
    assert.equal(await announcer.getAttribute('aria-atomic'), 'true')
    assert.equal(property(ax('status', ''), 'live'), 'polite')
    if (page.viewportSize().width < 1024)
      await button('Standings').press('Enter')
  }
  if (path === player || path.endsWith('/play')) {
    if (path === player)
      await page.getByRole('tab', { name: 'Standings' }).click()
    const label = `Rank 1 Player 1${path === player ? '' : ' (you)'} 1–0–0 3`
    await button(label).press('Enter')
    await audit(page, id + ' expanded standings', {
      tabs: path === player ? publicTabs : [],
      selected: 1,
    })
    const expandedLabel = label + ' OMW 50.0% · GW 50.0% · OGW 50.0%'
    await checkOutline(button(expandedLabel))
    const expanded = (await tree(session))('button', expandedLabel)
    assert.equal(property(expanded, 'expanded'), true)
    assert.match(expanded.description.value, /record 1–0–0, 3 match points/)
  }
  if (path.endsWith('/decklist')) {
    ax('combobox', 'Add cards to maindeck')
    const previous = button('Use a previous decklist')
    await tabTo(page, key, previous)
    await page.keyboard.press('Enter')
    await page.getByText('No previous submissions.').waitFor()
    assert.equal(await previous.getAttribute('aria-expanded'), 'true')
    await audit(page, id + ' previous decklists', { tabs: deckTabs })
    await button('Cancel').press('Enter')
    assert(await previous.evaluate((el) => el === document.activeElement))
    assert.equal(await previous.getAttribute('aria-expanded'), 'false')
    await tabTo(page, previous, button('Paste list'))
    await page.keyboard.press('Enter')
    const paste = page.getByRole('textbox', { name: 'Paste list' })
    await paste.fill('0 Island')
    await audit(page, id + ' invalid list', { tabs: deckTabs })
    await checkOutline(paste)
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
      async function open(path, label) {
        // Print preview uses crypto.randomUUID(), which needs a secure context.
        await page.goto('https://layout.test' + path)
        await page.waitForFunction(
          ([theme, text]) =>
            document.documentElement.classList.contains(theme) &&
            document.body?.innerText.includes(text),
          [colorScheme, label],
        )
        await resize(page, size)
        await page.addScriptTag({ path: axePath })
      }
      for (const entry of cases) {
        const [path, label, , , controls = []] = entry
        const id = [path, colorScheme, size[0]].join(' ')
        try {
          await open(path, label)
          const tabs =
            path === player || path === player + '?conflict'
              ? publicTabs
              : path.endsWith('/decklist')
                ? deckTabs
                : []
          await audit(page, id, {
            controls,
            tabs,
            limits: path.endsWith('?conflict')
              ? new Map([['color-contrast', tabs.length]])
              : path.endsWith('?roster') ||
                  path.endsWith('?review') ||
                  path.endsWith('/broadcast') ||
                  path.includes('?broadcast=')
                ? extraScan(controls).limits
                : path.includes('?timer=')
                  ? timerRemaining
                  : remaining,
          })
          for (const control of controls)
            await popups.checkPopup(page, control, scan)
          await exercise(page, session, entry, id)
          if (tabs.length) await exerciseTabs(page, tabs)
        } catch (error) {
          errors.push(id + ' ' + error.stack)
        }
      }
      try {
        console.log('Text contrast', colorScheme, size[0])
        await checkText(page, open)
      } catch (error) {
        errors.push(
          'Text contrast ' + colorScheme + ' ' + size[0] + ' ' + error.stack,
        )
      }
    }
  }
} finally {
  await browser.close()
}
assert.equal(errors.length, 0, errors.join('\n'))
