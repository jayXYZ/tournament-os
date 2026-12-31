import assert from 'node:assert/strict'
import { ink, ready, ring } from './paint.mjs'

const admin = '/admin/tournaments/LOCAL'
const player = '/tournaments/LOCAL'
const convention = '/admin/conventions/LOCAL/settings'
// WCAG 1.4.3 for text, and 1.4.11 for icons and focus indicators.
const minimum = { text: 4.5, large: 3, icon: 3 }

export async function checkStates(page, open, theme, width) {
  const button = (name, root = page) =>
    root.getByRole('button', { name, exact: true })
  const failures = []

  async function measure(label, target, { kind = 'text', ...options } = {}) {
    const result = await ink(page, target, options)
    const { ratio, size, weight, surfaces } = result
    if (kind === 'large')
      assert(size >= 24 || (size >= 18.66 && weight >= 700), label)
    console.log(
      'State',
      label,
      ratio.toFixed(2),
      kind,
      `rgb(${result.fg}) on rgb(${result.bg})`,
      surfaces > 1 ? surfaces + ' surfaces' : '',
    )
    if (kind !== 'disabled' && ratio < minimum[kind])
      failures.push(`${label} ${ratio.toFixed(2)}`)
    return result
  }

  // Check every edge and corner. Both neighbors matter: an inset outline
  // sits between the control's fill and the page.
  async function perimeter(label, target, options) {
    const result = await ring(page, target, options)
    const { outer, inner, coverage, thinnest, stroke } = result
    console.log(
      'Ring',
      label,
      `outer ${outer.toFixed(2)} inner ${inner.toFixed(2)}`,
      `coverage ${(coverage * 100).toFixed(0)}%`,
      result.kind,
      result.color,
    )
    // Chromium draws native outlines in two tones around the glyphs. Any
    // other control that falls back to one has lost its own outline.
    const native = options?.native && result.kind === 'auto'
    const contrast = native ? outer : Math.min(outer, inner)
    if (
      contrast < 3 ||
      coverage < 0.95 ||
      thinnest < stroke * 0.9 ||
      (!native && (result.kind === 'auto' || stroke < 2))
    )
      failures.push(`${label} ring ${JSON.stringify(result)}`)
    return result
  }

  // Tab through the controls in a scroller and back. Measure each where the
  // keyboard leaves it, because focusing it directly can scroll further.
  async function traverse(label, items, options) {
    const count = await items.count()
    assert(count > 1, label)
    await items.first().focus()
    const back = [...Array(count - 1).keys()].reverse()
    for (const [key, order] of [
      ['Tab', [...Array(count).keys()].slice(1)],
      ['Shift+Tab', back],
    ])
      for (const n of order) {
        await page.keyboard.press(key)
        await perimeter(`${label} ${n + 1} ${key}`, items.nth(n), {
          ...options,
          focused: true,
        })
      }
  }

  // Pointer states change filters and translucent fills under the label.
  async function pointer(label, control, text = control, options) {
    await page.mouse.move(0, 0)
    await measure(label, text, options)
    await ready(control)
    await control.hover()
    await measure(label + ' hover', text, options)
    await page.mouse.down()
    await measure(label + ' active', text, options)
    // Release elsewhere so that the control does not activate.
    await page.mouse.move(0, 0)
    await page.mouse.up()
  }

  async function confirmation(label, dialog, { action, cancel }) {
    await dialog.waitFor()
    // An odd height centers the dialog between pixels. Linux then drops the
    // outer half pixel of a ring inside it. Other platforms keep the real size.
    if (process.platform === 'linux')
      await dialog.evaluate((el) => {
        el.style.height = 2 * Math.ceil(el.offsetHeight / 2) + 'px'
      })
    await measure(
      label + ' icon',
      dialog.locator('[data-slot=alert-dialog-media] svg'),
      { kind: 'icon' },
    )
    await measure(label + ' title', dialog.getByRole('heading'))
    await measure(
      label + ' description',
      dialog.locator('[data-slot=alert-dialog-description]'),
    )
    await pointer(label + ' action', button(action, dialog))
    await perimeter(label + ' action', button(action, dialog))
    await perimeter(label + ' cancel', button(cancel, dialog))
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
  }

  async function overview(state, note, attention) {
    await open(`${admin}?timer=${state}`, 'QR code')
    const band = page.getByRole('region', { name: 'Live status' })
    const link = band.getByRole('link', { name: /^Round timer:/ })
    const figure = link.locator('p').first()
    assert.match(await figure.innerText(), /^\+\d+:\d\d$/)
    await measure(`Overview ${state} timer`, figure, { kind: 'large' })
    await pointer(
      `Overview ${state} instruction`,
      link,
      link.getByText(note, { exact: true }),
    )
    await measure(`Overview ${state} results`, band.getByText(attention))
    await perimeter(`Overview ${state} timer link`, link)
  }

  // Items use a filled highlight for focus. The fill replaces the outline, so
  // it has to stand out from the resting menu.
  async function item(label, target) {
    await page.mouse.move(0, 0)
    const rest = await measure(label, target)
    await target.focus()
    assert(await target.evaluate((el) => el === document.activeElement), label)
    const { bg } = await measure(label + ' highlighted', target)
    const ratio = await page.evaluate(
      (colors) => {
        const { Color, getContrast } = window.axe.commons.color
        return getContrast(...colors.map((c) => new Color(...c, 1)))
      },
      [rest.bg, bg],
    )
    console.log('Highlight', label, ratio.toFixed(2))
    if (ratio < 3) failures.push(`${label} highlight ${ratio.toFixed(2)}`)
  }

  const chip = () =>
    page
      .getByRole('navigation', { name: 'Tournament sections' })
      .getByRole('link', { name: /^Round timer:/ })

  const steps = {
    async Overtime() {
      await overview(
        'overtime',
        'Time is up. Extend or clear in Timer.',
        /^Time is up\. 1 result outstanding/,
      )
      const tabs = page.getByRole('navigation', { name: 'Tournament sections' })
      await perimeter(
        'Section tab',
        tabs.getByRole('link', { name: 'Settings' }),
      )
      for (const [label, name] of [
        ['Completed round', /^Swiss, Round 1: /],
        ['Current round', /^Swiss, Round 2: /],
      ]) {
        // The outline crosses the line between rounds. Compare it with the
        // page, then require the line to leave the outline uncovered.
        const round = page.getByRole('link', { name })
        const alone = await perimeter(label, round, {
          tooltip: true,
          hide: 'li > [aria-hidden]',
        })
        const { coverage } = await ring(page, round, { tooltip: true })
        assert(coverage > alone.coverage - 0.01, `${label} ${coverage}`)
      }
    },
    async 'Paused overtime'() {
      await overview(
        'pausedOvertime',
        'Paused. Resume or extend in Timer.',
        /^Time is up\. 1 result outstanding/,
      )

      for (const [path, label] of [
        [player, 'Avery Player'],
        [player + '/play', 'Report result'],
        [admin + '/timer', 'Paused in overtime'],
      ]) {
        await open(path + '?timer=pausedOvertime', label)
        const pill = page
          .locator('span:visible')
          .filter({ hasText: /^Paused \+2:05$/ })
          .last()
        await measure(path + ' paused overtime', pill)
        await measure(path + ' paused label', pill.getByText('Paused'))
      }
      await measure(
        'Paused overtime large timer',
        page.locator('p[aria-live=off]').filter({ hasText: '+2:05' }),
        { kind: 'large' },
      )
      await measure(
        'Paused overtime caption',
        page.getByText('Paused in overtime'),
      )
      const reset = page
        .locator('button[data-phase]')
        .filter({ hasText: 'reset' })
      await ready(reset)
      await measure('Reset timer', reset)
      await reset.hover()
      await measure('Reset timer hover', reset)
      await perimeter('Reset timer', reset)
      await perimeter('Timer chip', chip())
      // Freeze the hold before it completes and check the inverted face.
      const freeze = () =>
        page.evaluate(() => {
          window.requestAnimationFrame = () => 0
        })
      const holding = page.locator('button[data-phase=holding]')
      await freeze()
      await reset.hover()
      await page.mouse.down()
      await holding.waitFor()
      await measure('Reset timer holding', reset.locator('.hold-fill > span'))
      await page.mouse.move(0, 0)
      await page.mouse.up()
      // The outline has to stay visible while a key holds the button.
      await open(admin + '/timer?timer=pausedOvertime', 'Paused in overtime')
      await ready(reset)
      await freeze()
      await page.keyboard.press('Tab')
      await reset.focus()
      await page.keyboard.down('Space')
      await holding.waitFor()
      await perimeter('Reset timer holding', reset, { focused: true })
      await reset.blur()
      await page.keyboard.up('Space')
    },
    async 'Timer chip'() {
      const text = chip().locator('span').first()
      await open(admin + '/settings', 'Phase settings')
      await pointer('Timer chip running', chip(), text)
      // The running timer draws a 2px line directly under the tabs. Compare
      // the outline with the page on that edge.
      const tabs = page.getByRole('navigation', { name: 'Tournament sections' })
      for (const name of ['Settings', 'Overview'])
        await perimeter(
          `Section tab ${name}, timer running`,
          tabs.getByRole('link', { name }),
          { hide: '[data-slot=round-timer-rail]' },
        )
      for (const [state, caption] of [
        ['overtime', 'Time in round'],
        ['pausedOvertime', 'Paused in overtime'],
        ['idle', 'Timer not started'],
      ]) {
        await open(`${admin}/timer?timer=${state}`, caption)
        await pointer(`Timer chip ${state}`, chip(), text)
        await measure(
          `Timer page ${state}`,
          page.locator('p[aria-live=off]').filter({ hasText: /\d:\d\d$/ }),
          { kind: 'large' },
        )
      }
    },
    // These scroll sideways on narrow screens.
    async 'Keyboard scrolling'() {
      await open(admin + '/standings?review', 'Review standings')
      await traverse(
        'Section tab',
        page
          .getByRole('navigation', { name: 'Tournament sections' })
          .locator('a[data-active]'),
        { hide: '[data-slot=round-timer-rail]' },
      )
      await traverse(
        'Sort header',
        page.getByRole('columnheader').getByRole('button'),
      )
      await open(admin + '?late', 'QR code')
      await traverse(
        'Late round',
        page
          .getByRole('navigation', { name: 'Tournament timeline' })
          .getByRole('link'),
        { tooltip: true, hide: 'li > [aria-hidden]' },
      )
    },
    // These lists scroll inside their dialogs, which clip anything outside.
    async 'Dialog lists'() {
      await open(admin + '/standings?review', 'Review standings')
      await button('Review standings').click()
      const preview = page.getByRole('region', { name: 'Standings preview' })
      await perimeter('Standings preview', preview)
      const ranks = preview.getByRole('button')
      for (const [label, row] of [
        ['First', ranks.first()],
        ['Second', ranks.nth(1)],
        ['Last', ranks.last()],
      ])
        await perimeter(label + ' standings row', row)
      await ranks.first().focus()
      await page.keyboard.press('Tab')
      await perimeter(
        'Unranked heading',
        preview.getByRole('heading', { name: 'Unranked profile records' }),
        { focused: true },
      )
      // Favorites filtered to nobody leave only a status message to focus.
      await open(admin + '/standings?review', 'Review standings')
      await button('My favorites').click()
      await page.getByRole('searchbox').fill('No such player')
      await button('Browse ranks').click()
      const favorites = page.getByRole('dialog', {
        name: 'My favorites by rank',
      })
      await perimeter('No matching favorites', favorites.getByRole('status'))
      await open(player + '?decklists', 'Decklists')
      await button('Decklists').click()
      const lists = page
        .getByRole('dialog', { name: 'Decklists' })
        .getByRole('button', { name: /^Player \d+$/ })
      for (const [label, row] of [
        ['First', lists.first()],
        ['Second', lists.nth(1)],
        ['Last', lists.last()],
      ])
        await perimeter(label + ' decklist row', row)
      await lists.first().click()
      await perimeter(
        'Open decklist link',
        page.getByRole('link', { name: 'Open decklist in a new tab' }),
      )
      await open(admin + '/registrations?decklists', 'Missing decklists')
      await page.getByText('Missing decklists').click()
      // Tab scrolls each button just into view. Measure it where it lands.
      const missing = page.locator('details').getByRole('button')
      // The list loads once the panel is open. Each of the 24 players has a name
      // that opens their dialog and a Review.
      await missing.first().waitFor()
      assert.equal(await missing.count(), 48)
      await page.locator('summary').first().focus()
      for (let n = 0; n < 48; n++) {
        await page.keyboard.press('Tab')
        await perimeter(`Missing decklist button ${n + 1}`, missing.nth(n), {
          focused: true,
        })
      }
    },
    async 'Tournament settings'() {
      await open(admin + '/settings?contrast', 'Phase settings')
      await measure(
        'Tournament danger heading',
        page.getByRole('heading', { name: 'Danger zone' }).locator('span'),
      )
      const editor = page.getByRole('textbox', { name: 'Event details' })
      await perimeter('Event details editor', editor, {
        surface: page
          .locator('div')
          .filter({ has: editor })
          .and(page.locator('.bg-surface')),
      })
      for (const name of ['Bold', 'Link'])
        await perimeter('Event details ' + name, button(name).first())
      await button('Cancel event').click()
      await confirmation(
        'Cancel event',
        page.getByRole('alertdialog', { name: /^Cancel Friday/ }),
        { action: 'Cancel event', cancel: 'Keep event' },
      )
    },
    async 'Convention settings'() {
      await open(convention, 'Convention settings')
      await measure('Convention danger heading', page.getByText('Danger zone'))
      await button('Cancel convention').click()
      await confirmation(
        'Cancel convention',
        page.getByRole('alertdialog', { name: /^Cancel Local/ }),
        { action: 'Cancel convention', cancel: 'Keep convention' },
      )
      await button('Delete convention').click()
      const remove = page.getByRole('alertdialog', { name: /^Delete Local/ })
      await measure('Delete unavailable', button('Delete forever', remove), {
        kind: 'disabled',
      })
      await remove.getByRole('textbox').fill('Local Convention')
      await confirmation('Delete convention', remove, {
        action: 'Delete forever',
        cancel: 'Keep convention',
      })
    },
    async 'Payment errors'() {
      for (const [label, path, heading] of [
        ['Tournament', admin + '/settings?payout', 'Entry fee payout'],
        ['Convention', convention + '?payout', 'Badge fee payout'],
      ]) {
        await open(path, heading)
        await measure(
          label + ' payout error',
          page.getByText('Stripe could not complete this transfer.'),
        )
        await measure(
          label + ' payout status',
          page.locator('[data-slot=badge]').filter({ hasText: /^Failed$/ }),
        )
      }
      await page.evaluate(() =>
        sessionStorage.setItem(
          'paper-pairings:stripe-onboarding-organization',
          'org',
        ),
      )
      await open('/admin/stripe-return?contrast', 'Stripe is unavailable')
      await measure(
        'Stripe return error',
        page.getByText('Stripe is unavailable'),
      )
    },
    async 'Unpaired players'() {
      await open(admin + '/pairings?unpaired', 'Pair player')
      const notice = page.getByText('2 players need an opponent or a bye')
      await measure('Unpaired notice', notice)
      await measure('Unpaired icon', notice.locator('..').locator('svg'), {
        kind: 'icon',
      })
    },
    async 'Public tabs'() {
      await open(player, 'Avery Player')
      await perimeter('Public matches panel', page.getByRole('tabpanel'))
    },
    async Menus() {
      await open(admin + '/registrations?contrast', 'Casey Player')
      await button('Manage Casey Player').click()
      await item(
        'Drop player',
        page.getByRole('menuitem', { name: 'Drop player' }),
      )
      await item(
        'Set fixed table',
        page.getByRole('menuitem', { name: 'Set fixed table' }),
      )
      await page.keyboard.press('Escape')
      await page.getByRole('menu').waitFor({ state: 'detached' })
      await button('Open user menu').click()
      const account = page.locator('[data-slot=dropdown-menu-label]')
      await measure('Account name', account.locator('span').first())
      await measure('Account email', account.locator('span').last())
      await page.keyboard.press('Escape')
      await page.getByRole('menu').waitFor({ state: 'detached' })
      if (page.viewportSize().width < 768)
        await page.locator('header [data-sidebar=trigger]').click()
      await page
        .locator('[data-slot=sidebar-footer]')
        .getByRole('button', { name: /Local Games/ })
        .click()
      await measure('Workspace label', account)
      await measure(
        'Workspace role',
        page.getByRole('menuitem').getByText('owner'),
      )
    },
    async Fields() {
      await open('/fields', 'Format controls')
      for (const name of ['Active', 'Read only', 'Invalid chips'])
        await perimeter(name, page.getByLabel(name, { exact: true }), {
          surface: page
            .locator('[data-slot=combobox-chips]')
            .filter({ has: page.getByLabel(name, { exact: true }) }),
        })
      for (const name of ['Grouped formats', 'Invalid group'])
        await perimeter(name, page.getByLabel(name), {
          surface: page
            .locator('[data-slot=input-group]')
            .filter({ has: page.getByLabel(name) }),
        })
      for (const name of [
        'Format',
        'Active text',
        'Read-only text',
        'Invalid notes',
        'Invalid select',
        'Invalid checkbox',
        'Invalid switch',
        'Invalid radio',
      ])
        await perimeter(name, page.getByLabel(name, { exact: true }))
      // Each day of a two-day range, and the days beside it, touch a fill.
      for (const name of [
        /September 21st/,
        /September 22nd/,
        /September 23rd/,
        /September 24th/,
      ])
        await perimeter(
          `Range ${name.source}`,
          page.getByRole('button', { name }),
        )
      const day = page.getByRole('button', { name: /September 22nd/ })
      await day.click()
      assert.equal(
        await day.evaluate((el) => getComputedStyle(el).outlineStyle),
        'none',
        'Outline on a clicked day',
      )
      await pointer(
        'Day outside the month',
        page.getByRole('button', { name: /October 1st/ }),
      )
      await page.getByLabel('Grouped formats').press('ArrowDown')
      await measure(
        'Combobox group label',
        page.locator('[data-slot=combobox-label]'),
      )
      await page.keyboard.press('Escape')

      // Text, fill and hairline are the cues other than the cursor.
      const looks = {}
      for (const state of ['Active', 'Read-only', 'Disabled']) {
        const field = page.getByLabel(state + ' text')
        const { fg, bg } = await measure(state + ' field value', field, {
          kind: state === 'Disabled' ? 'disabled' : 'text',
          value: true,
        })
        looks[state] = await field.evaluate(
          (el, colors) =>
            [...colors, getComputedStyle(el).boxShadow].join(' / '),
          [fg, bg],
        )
      }
      console.log('Field states', theme, looks)
      assert.notEqual(looks.Active, looks['Read-only'])
      assert.notEqual(looks.Active, looks.Disabled)
    },
  }
  // Primitive states do not depend on the viewport.
  if (width >= 1024)
    steps.Gallery = () =>
      gallery(page, open, theme, { measure, perimeter, pointer, item })
  // Report every failure in one run.
  for (const [name, step] of Object.entries(steps)) {
    try {
      await step()
    } catch (error) {
      failures.push(name + ' ' + error.stack)
    }
  }
  assert.equal(failures.length, 0, failures.join('\n'))
}

// The development gallery puts every primitive on a dotted surface. Measure
// each distinct focusable control, and the pointer states of each button.
async function gallery(
  page,
  open,
  theme,
  { measure, perimeter, pointer, item },
) {
  await open('/dev/theme', 'Generate pairings')
  const panel = page.locator('body div.' + theme).first()
  // Only this gallery has dots. Measure labels on the plain surface that the
  // app uses, then restore the dots for the outlines.
  const dots = await panel.evaluateHandle((el) =>
    [el, ...el.querySelectorAll('div')].find((node) =>
      getComputedStyle(node).backgroundImage.startsWith('radial-gradient'),
    ),
  )
  await dots.evaluate((el) => (el.style.backgroundImage = 'none'))
  for (const variant of [
    'default',
    'brand',
    'outline',
    'secondary',
    'ghost',
    'destructive',
    'link',
  ]) {
    const row = panel
      .locator('span')
      .filter({ hasText: new RegExp(`^${variant}$`) })
      .first()
      .locator('..')
    const sizes = row.getByRole('button', { name: 'Create event' })
    assert((await sizes.count()) === 4, variant)
    for (const control of await sizes.all())
      await pointer(
        `Button ${variant} ${await control.getAttribute('data-size')}`,
        control,
      )
    await measure(
      `Button ${variant} expanded`,
      row.getByRole('button', { name: 'Open' }),
    )
    await measure(
      `Button ${variant} disabled`,
      row.getByRole('button', { name: 'Disabled' }),
      { kind: 'disabled' },
    )
  }
  await dots.evaluate((el) => (el.style.backgroundImage = ''))
  const controls = panel.locator(
    'a[href],button:enabled,input:enabled,textarea:enabled,[tabindex="0"]',
  )
  const handles = await controls.evaluateAll((elements) => {
    const seen = new Set()
    return elements.flatMap((el, index) => {
      const surface =
        el.closest('[data-slot=combobox-chips],[data-slot=input-group]') ?? el
      const own = el.tagName === 'INPUT' ? surface : el
      // Skip form mirrors, pointer-only buttons and groups that pass focus
      // to an item. Roving items stay reachable with the arrow keys.
      if (
        el.matches(
          '[aria-hidden=true],[data-slot=input-group-button][tabindex="-1"],[role=tablist],[role=radiogroup]',
        )
      )
        return []
      const key = [
        el.tagName,
        el.className,
        own.className,
        el.dataset.state,
        el.dataset.active,
        el.dataset.rangeStart,
        el.dataset.rangeEnd,
        el.dataset.rangeMiddle,
        el.ariaInvalid,
        el.ariaExpanded,
        el.readOnly,
        el.closest('[data-slot=tabs-list]')?.dataset.variant,
      ].join('|')
      if (!el.checkVisibility({ visibilityProperty: true }) || seen.has(key))
        return []
      seen.add(key)
      return [
        {
          index,
          grouped: own !== el,
          panel: el.role === 'tabpanel',
          line: !!el.closest('[data-slot=tabs-list][data-variant=line]'),
          name: [
            el.dataset.slot ?? el.tagName.toLowerCase(),
            el.dataset.variant,
            el.ariaLabel ?? (el.innerText || el.placeholder || el.value),
            el.ariaInvalid === 'true' && 'invalid',
            el.ariaExpanded === 'true' && 'expanded',
            el.readOnly && 'read-only',
            el.closest('[data-slot=tabs-list][data-variant=line]') && 'line',
          ]
            .filter(Boolean)
            .join(' ')
            .replace(/\s+/g, ' ')
            .slice(0, 60),
        },
      ]
    })
  })
  // Guard against a selector or deduplication change dropping a state.
  for (const state of [
    /^input Invalid invalid$/,
    /^input .*read-only$/,
    /^select-trigger .*invalid$/,
    /^checkbox .*invalid$/,
    /^button default .*expanded$/,
    /^button destructive .*expanded$/,
    /^tabs-trigger Maindeck/,
    /^tabs-trigger .*line$/,
    /^tabs-content/,
    /^switch/,
    /^radio-group-item/,
    /^combobox-chip-input/,
    /^breadcrumb-link/,
    /September 23rd, 2026, selected$/,
  ])
    assert(
      handles.some(({ name }) => state.test(name)),
      'Missing gallery control ' + state,
    )
  // Focusing a tab selects it and hides the current panel. Check that first.
  handles.sort((a, b) => Number(b.panel) - Number(a.panel))
  for (const { index, grouped, line, name } of handles) {
    const target = controls.nth(index)
    await perimeter(`Gallery ${index} ${name}`, target, {
      surface: grouped
        ? target.locator(
            'xpath=ancestor::*[@data-slot="combobox-chips" or @data-slot="input-group"][1]',
          )
        : target,
      pseudo: line ? '::before' : undefined,
      native: name.startsWith('breadcrumb-link'),
    })
  }

  await panel.getByRole('button', { name: 'Event actions' }).nth(1).click()
  const menu = page.getByRole('menu')
  await measure(
    'Menu group label',
    menu.locator('[data-slot=dropdown-menu-label]').first(),
  )
  await measure(
    'Menu sort label',
    menu.locator('[data-slot=dropdown-menu-label]').last(),
  )
  await measure(
    'Menu shortcut',
    menu.locator('[data-slot=dropdown-menu-shortcut]'),
  )
  await item(
    'Menu checkbox',
    menu.getByRole('menuitemcheckbox', { name: 'Show test events' }),
  )
  await item('Menu radio', menu.getByRole('menuitemradio', { name: 'Date' }))
  await item(
    'Menu delete',
    menu.getByRole('menuitem', { name: 'Delete event' }),
  )
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'detached' })
  await panel.getByRole('combobox').filter({ hasText: 'Pick a format' }).click()
  await measure('Select group label', page.locator('[data-slot=select-label]'))
  // The list opens with its first item highlighted.
  await item('Select item', page.getByRole('option', { name: 'Legacy' }))
}
