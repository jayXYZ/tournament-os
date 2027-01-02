import assert from 'node:assert/strict'

// Catch delays even if a control looks correct after Playwright auto-waits.
function remainingMotion() {
  const timed = (value) =>
    value.split(',').some((time) => parseFloat(time) !== 0)
  return Array.from(document.querySelectorAll('*'))
    .filter((el) => {
      const s = getComputedStyle(el)
      return (
        s.scrollBehavior === 'smooth' ||
        (s.transitionProperty !== 'none' &&
          (timed(s.transitionDuration) || timed(s.transitionDelay))) ||
        (s.animationName !== 'none' &&
          (timed(s.animationDuration) || timed(s.animationDelay)))
      )
    })
    .slice(0, 5)
    .map((el) => el.outerHTML.slice(0, 170))
}

// Track the document capture handlers Radix installs for Escape.
function trackEscape() {
  const handlers = new Set()
  for (const method of ['addEventListener', 'removeEventListener']) {
    const original = document[method]
    document[method] = function (name, listener, options) {
      if (name === 'keydown' && (options === true || options?.capture)) {
        if (method === 'addEventListener') handlers.add(listener)
        else handlers.delete(listener)
      }
      return original.call(this, name, listener, options)
    }
  }
  window.escapeHandlers = handlers
}

export async function checkMotion(page, sizes, openPage) {
  await page.addInitScript(trackEscape)
  for (const reducedMotion of ['reduce', 'no-preference']) {
    for (const colorScheme of ['light', 'dark']) {
      for (const size of sizes) {
        console.log(reducedMotion, colorScheme, size[0])
        await page.emulateMedia({ reducedMotion, colorScheme })
        const open = async (path) => {
          await openPage(page, size, path)
          assert.equal(
            await page.evaluate(() =>
              document.documentElement.classList.contains('dark'),
            ),
            colorScheme === 'dark',
          )
        }
        await exercise(page, open, reducedMotion === 'reduce', size[0])
      }
    }
  }
}

async function exercise(page, open, reduce, width) {
  const button = (name) => page.getByRole('button', { name, exact: true })
  const check = async () => {
    if (reduce)
      assert.deepEqual(await page.evaluate(remainingMotion), [], page.url())
  }
  async function timing(locator, normal, property = 'animationDuration') {
    const seconds = await locator.evaluate(
      (el, key) => getComputedStyle(el)[key],
      property,
    )
    assert.equal(
      seconds,
      reduce ? '0s' : normal,
      locator.toString() + ' ' + property,
    )
  }
  async function closed(trigger, baseline) {
    await page.waitForFunction(
      ([el, count]) =>
        (!el || document.activeElement === el) &&
        !document.body.hasAttribute('data-scroll-locked') &&
        getComputedStyle(document.body).pointerEvents !== 'none' &&
        !document.querySelector(
          '[role=dialog],[role=alertdialog],[role=menu],[data-slot$="-overlay"]',
        ) &&
        window.escapeHandlers.size === count,
      [trigger ? await trigger.elementHandle() : null, baseline],
    )
  }
  async function dismiss(trigger, selector, duration, flip) {
    const baseline = await page.evaluate(() => window.escapeHandlers.size)
    await trigger.press('Enter')
    const surface = page.locator(selector)
    await surface.waitFor()
    await timing(surface, duration)
    if (reduce)
      assert.equal(
        await surface.evaluate((el) => getComputedStyle(el).opacity),
        '1',
      )
    await check()
    await page.waitForFunction(
      (count) => window.escapeHandlers.size > count,
      baseline,
    )
    await page.keyboard.press('Escape')
    if (flip === 'during-exit') {
      await page.waitForFunction(() =>
        document.getAnimations().some((a) => a.animationName === 'exit'),
      )
    }
    if (flip) await page.emulateMedia({ reducedMotion: 'reduce' })
    await surface.waitFor({ state: 'detached' })
    await closed(trigger, baseline)
    if (flip) await page.emulateMedia({ reducedMotion: 'no-preference' })
  }

  await open('/admin/conventions')
  const create = button('Create new convention')
  await timing(create, '0.1s', 'transitionDuration')
  // Exercise the ordinary exit and rapid preference changes on reopen.
  await dismiss(create, '[role=dialog]', '0.2s')
  if (!reduce) {
    await dismiss(create, '[role=dialog]', '0.2s', 'immediate')
    for (let i = 0; i < 3; i++) {
      await dismiss(create, '[role=dialog]', '0.2s', 'during-exit')
    }
  }
  await dismiss(button('Open user menu'), '[role=menu]', '0.1s')
  if (width < 768) {
    const trigger = page.locator('header [data-sidebar=trigger]')
    await dismiss(trigger, '[data-mobile=true]', '0.2s')
    await trigger.click({ trial: true })
  } else {
    const toggle = page.locator(
      '[data-slot=sidebar-header] [data-sidebar=trigger]',
    )
    const brand = page.locator('[data-slot=sidebar-header] a')
    await toggle.click()
    await brand.waitFor({ state: 'hidden' })
    await toggle.click()
    await timing(brand, '0.075s', 'transitionDelay')
    if (reduce)
      assert.equal(
        await brand.evaluate((el) => getComputedStyle(el).opacity),
        '1',
      )
    await brand.waitFor()
  }

  // Closing a nested listbox must leave its parent dialog usable.
  await open('/admin/tournaments/LOCAL/pairings?unpaired')
  const beforePair = await page.evaluate(() => window.escapeHandlers.size)
  await button('Pair player').first().press('Enter')
  const opponent = page.getByRole('combobox', { name: 'Opponent' })
  await opponent.press('Enter')
  const choices = page.getByRole('listbox')
  await choices.waitFor()
  await check()
  await page.keyboard.press('Escape')
  await choices.waitFor({ state: 'detached' })
  await page.waitForFunction(
    (el) => document.activeElement === el,
    await opponent.elementHandle(),
  )
  await page.keyboard.press('Escape')
  await closed(null, beforePair)

  await open('/admin/tournaments/LOCAL/pairings?ready')
  await page.evaluate(() => {
    window.advances = []
    window.addEventListener('layout-advance', (event) => {
      event.preventDefault()
      window.advances.push(event.detail)
    })
  })
  const hold = page.locator('[data-attention] button[data-phase]')
  const timer = page.getByLabel('Round timer: open timer controls')
  const initial = await timer.innerText()
  assert.match(initial, /\d+:\d+/)
  const sections = page.getByRole('navigation', { name: 'Tournament sections' })
  const rail = sections.locator('[data-slot=round-timer-rail]')
  // Measure the final border after the subnav slides into place. Its
  // descendants include a repeating attention ring, so wait only on the nav.
  await sections.evaluate((el) =>
    Promise.all(el.getAnimations().map((animation) => animation.finished)),
  )
  const { nav, line, tab } = await rail.evaluate((el) => ({
    nav: el.closest('nav').getBoundingClientRect().toJSON(),
    line: el.getBoundingClientRect().toJSON(),
    tab: el
      .closest('nav')
      .querySelector('[data-active=true]')
      .getBoundingClientRect()
      .toJSON(),
  }))
  // The fixture starts with 40 of 50 minutes left. The line spans the
  // workspace border even when the tabs themselves scroll horizontally.
  assert(Math.abs(line.height - 2) < 0.01)
  assert(line.top >= tab.bottom - 0.01)
  assert(Math.abs(line.bottom - nav.bottom) < 1)
  assert(Math.abs(line.right - nav.right) < 1)
  assert(Math.abs(line.width / nav.width - 0.8) < 0.01)
  // As long as the gap between two moves, so the rail never stops.
  await timing(rail, '1s', 'transitionDuration')
  assert.equal(
    await hold.evaluate(
      (el) => getComputedStyle(el.parentElement, '::before').animationName,
    ),
    reduce ? 'none' : 'advance-step-ring',
  )
  // A transform can still move the button when its transition is instant.
  await hold.hover()
  assert.equal(
    await hold.evaluate((el) => {
      const transform = getComputedStyle(el).transform
      return transform === 'none' ? 0 : new DOMMatrix(transform).m42
    }),
    reduce ? 0 : -1,
  )
  await page.mouse.move(0, 0)
  await dismiss(hold, '[role=alertdialog]', '0.2s')
  assert.equal(await page.evaluate(() => window.advances.length), 0)
  await hold.focus()
  await page.keyboard.down('Space')
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-phase=holding]')
    return el && parseFloat(el.style.getPropertyValue('--hold-progress')) > 0.1
  })
  const fill = hold.locator('.hold-fill')
  assert.equal(
    await fill.evaluate((el) => getComputedStyle(el).clipPath === 'none'),
    reduce,
  )
  await page.locator('[data-phase=pending]').waitFor()
  await page.keyboard.up('Space')
  assert.equal(await hold.getAttribute('aria-disabled'), 'true')
  if (reduce) assert.equal(await fill.innerText(), 'Working…')
  await check()
  await page.evaluate(() => window.advances[0]())
  await page.locator('[data-phase=success]').waitFor()
  assert.equal(await fill.innerText(), 'Round completed')
  assert.equal(
    await page.locator('[data-attention] [role=status]').textContent(),
    'Round completed',
  )
  await check()
  await page.locator('[data-attention] [data-phase=idle]').waitFor()
  assert.equal(await page.evaluate(() => window.advances.length), 1)
  assert.notEqual(await timer.innerText(), initial)
  assert((await rail.boundingBox()).width < line.width)
  assert.equal(await page.getByRole('alertdialog').count(), 0)

  await open('/tournaments/LOCAL/play')
  const report = button('Report result')
  const beforeReport = await page.evaluate(() => window.escapeHandlers.size)
  await report.press('Enter')
  const dialog = page.getByRole('dialog')
  const preview = dialog.getByRole('status')
  const before = await preview.innerText()
  await button('More game wins for You').click()
  assert.notEqual(await preview.innerText(), before)
  await check()
  await page.keyboard.press('Escape')
  await closed(report, beforeReport)
  await report.click({ trial: true })

  await open('/tournaments/LOCAL/decklist')
  const input = page.getByRole('combobox', { name: 'Add cards to maindeck' })
  await input.fill('4 Lightning Bolt')
  await input.press('Enter')
  const row = page.locator('.deck-row-added')
  assert.match(await row.innerText(), /Lightning Bolt/)
  await timing(row, '0.9s')
  assert(await input.evaluate((el) => document.activeElement === el))
  await check()
  await page.evaluate(() => window.dispatchEvent(new Event('layout-toast')))
  const notice = page.locator('[data-sonner-toast][data-mounted=true]')
  assert.equal(await notice.innerText(), 'Decklist saved')
  await check()
  await row.waitFor({ state: 'detached' })
  await button('Add one Lightning Bolt').waitFor()

  if (width === 1440) {
    await open('/dev/theme')
    await timing(page.locator('[data-slot=skeleton]').first(), '2s')
    await timing(page.getByRole('status', { name: 'Loading' }).first(), '1s')
    const toggle = page.getByRole('switch').first()
    await toggle.click()
    assert.equal(await toggle.getAttribute('aria-checked'), 'true')
    await check()
    await dismiss(
      button('Round timer').first(),
      '[data-slot=popover-content]',
      '0.15s',
    )
    await dismiss(
      button('Match details').first(),
      '[data-slot=sheet-content]',
      '0.2s',
    )
    const formats = page.getByPlaceholder('Search formats').first()
    await formats.press('ArrowDown')
    const popup = page.locator('[data-slot=combobox-content]')
    await timing(popup, '0.1s')
    await check()
    await page.keyboard.press('Escape')
    await popup.waitFor({ state: 'detached' })
    assert(await formats.evaluate((el) => document.activeElement === el))
    await button('Hover for tooltip').first().hover()
    const tooltip = page.locator('[data-slot=tooltip-content]')
    await timing(tooltip, '0.14s')
    await page.keyboard.press('Escape')
    await tooltip.waitFor({ state: 'detached' })
  }
}
