import assert from 'node:assert/strict'

export async function checkFocus(browser, sizes, serve, resize) {
  const errors = []
  for (const size of sizes) {
    const mobile = size[0] < 768
    const page = await browser.newPage({
      hasTouch: mobile,
      serviceWorkers: 'block',
    })
    page.setDefaultTimeout(4500)
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('**/*', serve)
    for (const reducedMotion of ['no-preference', 'reduce']) {
      for (const colorScheme of ['light', 'dark']) {
        console.log(
          browser.browserType().name(),
          size[0],
          colorScheme,
          reducedMotion,
        )
        await page.emulateMedia({ colorScheme, reducedMotion })
        async function open(path) {
          await page.goto('http://layout.test' + path)
          await page.waitForFunction(
            (theme) => document.documentElement.classList.contains(theme),
            colorScheme,
          )
          await resize(page, size)
        }
        await exercise(page, mobile, open)
        assert.deepEqual(errors, [])
      }
    }
    await page.close()
  }
}

async function exercise(page, mobile, open) {
  const button = (name) => page.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog')
  // Plain Tab skips buttons in the macOS WebKit harness.
  const optionTab =
    process.platform === 'darwin' &&
    page.context().browser().browserType().name() === 'webkit'
  const press = (key) =>
    page.keyboard.press(optionTab && key.endsWith('Tab') ? 'Alt+' + key : key)
  async function focused(locator) {
    await page.waitForFunction(
      (el) => el === document.activeElement,
      await locator.elementHandle(),
    )
  }
  async function tabTo(trigger) {
    await trigger.waitFor()
    for (let i = 0; i < 30; i++) {
      await press('Tab')
      if (await trigger.evaluate((el) => el === document.activeElement)) return
    }
    assert.fail('Tab did not reach ' + trigger)
  }
  async function enter(name, control) {
    await page.getByRole('dialog', { name, exact: true }).waitFor()
    await focused(control)
    await press('Tab')
    assert(await dialog.evaluate((el) => el.contains(document.activeElement)))
    assert(await control.evaluate((el) => el !== document.activeElement))
    await press('Shift+Tab')
    await focused(control)
  }
  async function trackPointerUse() {
    await page.evaluate(() => {
      window.keyboardInput = []
      document.addEventListener(
        'keydown',
        (event) => window.keyboardInput.push(event.key),
        true,
      )
      document.addEventListener('focusin', ({ target }) => {
        if (target.isContentEditable || target.matches('input,textarea'))
          window.keyboardInput.push(target.tagName)
      })
    })
  }
  async function noKeyboardInput() {
    assert.deepEqual(await page.evaluate(() => window.keyboardInput), [])
  }
  async function keyboardFocus(target) {
    assert(
      await target.evaluate((el) => {
        const style = getComputedStyle(el)
        return (
          el.matches(':focus-visible') &&
          style.outlineStyle !== 'none' &&
          parseFloat(style.outlineWidth) > 0
        )
      }),
      'Missing keyboard focus outline on ' + target,
    )
  }
  async function closed(target) {
    await page.locator('[role=dialog]').waitFor({ state: 'detached' })
    await focused(target)
    assert(
      await page.evaluate(
        () =>
          !document.body.hasAttribute('data-scroll-locked') &&
          getComputedStyle(document.body).pointerEvents !== 'none',
      ),
    )
  }

  // A click on plain text sets where the keyboard works from: Page Down
  // scrolls this page, and Tab goes to the control beside the click. An area
  // that takes focus on click breaks one or the other.
  await open('/admin/tournaments/LOCAL/standings')
  const view = page.locator('[data-slot=admin-view]')
  await page.getByRole('searchbox').waitFor()
  assert(await view.evaluate((el) => el.scrollHeight > el.clientHeight))
  // Its margin, clear of the sidebar's handle.
  const box = await view.boundingBox()
  await page.mouse.click(box.x + 12, box.y + box.height / 2)
  await press('PageDown')
  await page
    .waitForFunction((el) => el.scrollTop > 0, await view.elementHandle())
    .catch(() => assert.fail('Page Down did not scroll the page'))
  await view.evaluate((el) => el.scrollTo(0, el.scrollHeight))
  const row = view.locator('tbody tr').last()
  await row
    .locator('td')
    .filter({ hasNot: page.locator('a, button') })
    .first()
    .click()
  await press('Tab')
  assert(
    await view.evaluate(
      (el) => el.scrollTop > 0 && el.contains(document.activeElement),
    ),
    'Tab did not continue from the click',
  )

  await open('/admin')
  const rail = page.locator('[data-slot=sidebar-header] [data-sidebar=trigger]')
  if (mobile) {
    const toggle = page.locator('header [data-sidebar=trigger]')
    await tabTo(toggle)
    await press('Enter')
    await enter('Sidebar', dialog.locator('[data-sidebar=trigger]'))
    await press('Escape')
    await closed(toggle)
    await keyboardFocus(toggle)
    await press('Space')
    await dialog
      .getByRole('link', { name: 'Conventions', exact: true })
      .press('Enter')
    await page.waitForURL('**/admin/conventions')
    await press('Escape')
    await closed(toggle)
    await trackPointerUse()
    await toggle.click()
    await dialog.waitFor()
    await page
      .locator('[data-slot=sheet-overlay]')
      .click({ position: { x: page.viewportSize().width - 5, y: 100 } })
    await closed(toggle)
    await toggle.tap()
    await dialog.locator('[data-sidebar=trigger]').tap()
    await closed(toggle)
    await noKeyboardInput()
    await press('Control+b')
    await dialog.waitFor()
    await page.setViewportSize({ width: 1440, height: 900 })
    await closed(rail)
  } else {
    await tabTo(rail)
    await press('Enter')
    await page.locator('[data-slot=sidebar][data-state=collapsed]').waitFor()
    await focused(rail)
    await press('Space')
    await page.locator('[data-slot=sidebar][data-state=expanded]').waitFor()
    await focused(rail)
  }

  await open('/tournaments/LOCAL/play')
  const report = button('Report result')
  const more = button('More game wins for You')
  await tabTo(report)
  await press('Enter')
  await enter('Report match result', more)
  const preview = dialog.getByRole('status')
  const initial = await preview.innerText()
  await press('Space')
  assert.notEqual(await preview.innerText(), initial)
  await press('Escape')
  await closed(report)
  await keyboardFocus(report)
  await press('Space')
  await focused(more)
  assert.equal(await preview.innerText(), initial)
  await more.click()
  await press('Escape')
  await closed(report)
  await trackPointerUse()
  const activate = mobile ? 'tap' : 'click'
  await report[activate]()
  await focused(more)
  await dialog.getByRole('button', { name: 'Close', exact: true })[activate]()
  await closed(report)
  await noKeyboardInput()

  // Simulate navigation claiming focus after the portal leaves the DOM,
  // before Radix calls the report dialog's close autofocus handler.
  const destination = mobile
    ? button('Match')
    : page.getByRole('link', { name: 'Event page', exact: true })
  const target = await destination.elementHandle()
  await report.press('Enter')
  await focused(more)
  await dialog.evaluate((surface, control) => {
    surface.addEventListener(
      'focusScope.autoFocusOnUnmount',
      () => control.focus(),
      { capture: true, once: true },
    )
  }, target)
  await press('Escape')
  await closed(destination)

  await open('/tournaments/LOCAL')
  await page.getByRole('link', { name: 'Open my player view' }).first().click()
  await report.press('Enter')
  await focused(more)
  await page.goBack()
  await page.waitForURL('**/tournaments/LOCAL')
  await closed(page.locator('body > main'))
}
