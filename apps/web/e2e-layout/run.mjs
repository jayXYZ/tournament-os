import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import { chromium, webkit } from '@playwright/test'
import { launch, originalViewport, resize, serve } from './harness.mjs'
import { checkMotion } from './motion.mjs'

const motion = process.argv.includes('--motion')

const cases = {
  '/': 'Event schedule',
  '/settings': 'Missing result',
  '/?setup': 'Choose your player name',
  '/invitation': 'Reopen the link',
  '/users/PLAYER': 'Casey Player',
  '/join/LOCAL': 'Code not found',
  '/series/LOCAL': 'Open now',
  '/series/LOCAL?series=line': '5 of 8 players for the next session',
  '/series/LOCAL?unreviewed': 'Unreviewed organizer',
  '/series/LOCAL?suspended': 'This event is suspended',
  '/sign-in': 'Sign in',
  '/sign-up': 'Sign up',
  '/dev/theme': 'Generate pairings',
  '/conventions/LOCAL': 'Local Convention',
  '/conventions/LOCAL?badges': 'Request this badge',
  '/conventions/LOCAL?badges=pending': 'pending organizer approval',
  '/conventions/LOCAL?badges=waitlisted': 'on the badge waitlist',
  '/conventions/LOCAL/payment': 'No payment found',
  '/tournaments/LOCAL': 'Avery Player',
  '/tournaments/LOCAL?series': 'You have a seat in Friday Pod #3',
  '/tournaments/LOCAL/payment': 'No payment found',
  '/tournaments/LOCAL/play': 'Report result',
  '/tournaments/LOCAL/decklist': 'Submit decklist',
  '/admin': 'Create new tournament',
  '/?unreviewed': 'Unreviewed organizer',
  '/admin?unreviewed': 'awaiting review',
  '/conventions/LOCAL?unreviewed': 'Unreviewed organizer',
  '/tournaments/LOCAL?unreviewed': 'Unreviewed organizer',
  '/?suspended': 'Suspended',
  '/admin?suspended': 'is suspended',
  '/conventions/LOCAL?suspended': 'This event is suspended',
  '/tournaments/LOCAL?suspended': 'This event is suspended',
  '/tournaments/LOCAL/play?suspended': 'This event is suspended',
  '/admin/staff': 'Invite staff',
  '/admin/organization': 'Organization profile',
  '/admin/stripe-return': 'Back to organization',
  '/admin/conventions': 'Create new convention',
  '/admin/conventions/LOCAL': 'Manage events',
  '/admin/conventions/LOCAL/settings': 'Convention settings',
  '/admin/conventions/LOCAL/log': 'Audit log',
  '/admin/conventions/LOCAL/events': 'Attach existing',
  '/admin/conventions/LOCAL/events/new': 'The start and venue follow',
  '/admin/conventions/LOCAL/registrations': 'Badge registrations',
  '/admin/conventions/LOCAL/registrations?badges': 'pending review',
  '/admin/tournaments/new': '4 Swiss rounds',
  '/admin/tournaments/LOCAL': 'Avery Player',
  '/admin/tournaments/LOCAL/settings': 'Phase settings',
  '/admin/tournaments/LOCAL/settings?series': 'Keep running',
  '/admin/tournaments/LOCAL/settings?times': 'Add start times',
  '/admin/tournaments/LOCAL/log': 'No activity yet',
  '/admin/tournaments/LOCAL/registrations': 'Casey Player',
  '/admin/tournaments/LOCAL/registrations?series': 'Close line',
  '/admin/tournaments/LOCAL/pairings': 'Avery Player',
  '/admin/tournaments/LOCAL/standings': 'Player 24',
  '/admin/tournaments/LOCAL/standings?review': 'Review standings',
  '/admin/tournaments/LOCAL/registrations?roster': 'Waitlist ticket 9',
  '/admin/tournaments/LOCAL/timer': 'Pause',
  '/tournaments/LOCAL/play?draft=drafting': 'Pod 1 · Seat 3',
  '/tournaments/LOCAL/play?draft=building': 'Deck building',
  '/admin/tournaments/LOCAL/pairings?draft=drafting': 'Draft seats',
  '/admin/tournaments/LOCAL/timer?draft=building': 'Deck building length',
  '/?guest': 'Sign in',
  '/admin?guest': 'Sign in to manage',
  '/tournaments/LOCAL?guest': 'Friday Night Championship',
  '/tournaments/LOCAL/play?guest': 'Sign in to play',
  '/tournaments/LOCAL/decklist?closed': 'Submission is closed',
  '/admin/tournaments/LOCAL/pairings?unpaired': 'Pair player',
  '/admin/tournaments/LOCAL/pairings?ready': 'End round & post standings',
  '/admin/tournaments/LOCAL/pairings?timer=idle&longRound': '4:00:00',
}
// A new page must have a positive content assertion, including splats.
// Layouts with their own index are covered through their child routes.
const files = await readdir('src/routes')
for (const file of files.filter(
  (f) => f.endsWith('.tsx') && !f.startsWith('-') && f !== '__root.tsx',
)) {
  const name = file.slice(0, -4)
  if (files.includes(name + '.index.tsx')) continue
  const path =
    '/' +
    name
      .split('.')
      .filter((x) => x !== 'index' && x !== '$')
      .map((x) =>
        x === '$publicCode' ? 'PLAYER' : x.startsWith('$') ? 'LOCAL' : x,
      )
      .join('/')
  assert(path in cases, 'Missing route ' + file)
}

// CSS pixels, width/height then simulated insets in top/right/bottom/left order.
const sizes = [
  [390, 844, 59, 0, 34, 0],
  [844, 390, 0, 44, 21, 59],
  [667, 375, 0, 44, 21, 44],
  [320, 568, 0, 0, 0, 0],
  [568, 320, 0, 0, 0, 0],
  [768, 1024, 24, 0, 20, 0],
  [1024, 768, 24, 32, 20, 18],
  [1440, 900, 0, 0, 0, 0],
  [1024, 680, 0, 59, 21, 59],
  [1024, 768, 0, 0, 0, 0],
  [1280, 800, 0, 0, 0, 0],
]

function checkLayout([width, height, top, right, bottom, left]) {
  const problems = []
  const check = (valid, message) => {
    if (!valid) problems.push(message)
  }
  check(
    !document.body.innerText.includes('Something went wrong!'),
    'route error',
  )
  const root = document.documentElement
  const body = getComputedStyle(document.body)
  check(
    innerWidth === width && innerHeight === height,
    'viewport ' + innerWidth + 'x' + innerHeight,
  )
  check(
    [
      body.paddingTop,
      body.paddingRight,
      body.paddingBottom,
      body.paddingLeft,
    ].join() === [top, right, bottom, left].map((n) => n + 'px').join(),
    'body insets',
  )
  const selectors =
    'html,body,body>main,[data-slot=sidebar-inset],[data-slot=admin-view],[data-slot=card],[data-site-sticky],[data-site-footer],body>main>header,nav[aria-label="Tournament sections"],[aria-label="Tournament progress"]'
  for (const el of document.querySelectorAll(selectors)) {
    check(
      el.scrollWidth <= el.clientWidth + 1,
      (el.dataset.slot || el.tagName) +
        ' overflow ' +
        el.scrollWidth +
        '/' +
        el.clientWidth,
    )
  }
  for (const el of document.querySelectorAll(
    'body>main,[data-auth-panel],[data-slot=sidebar-container],[data-slot=sidebar-inset],[data-slot=admin-view],[data-site-footer]>div,[data-site-sticky]>div',
  )) {
    const rect = el.getBoundingClientRect()
    if (!rect.width) continue
    check(
      rect.left >= left - 1 &&
        rect.right <= width - right + 1 &&
        rect.top >= top - 1,
      'unsafe ' + (el.dataset.slot || el.tagName),
    )
    if (el.dataset.slot)
      check(
        rect.height > 40 && rect.bottom <= height - bottom + 1,
        'workspace height ' + el.dataset.slot,
      )
  }
  const controls = document.querySelector('[aria-label="Tournament progress"]')
  if (controls) {
    const nav = controls.closest('nav[aria-label="Tournament sections"]')
    const tabs = nav.querySelector('.overflow-x-auto')
    const tab = tabs.querySelector('[data-active=true]').getBoundingClientRect()
    const row = tabs.getBoundingClientRect()
    const group = controls.getBoundingClientRect()
    check(
      tab.left >= row.left - 1 && tab.right <= row.right + 1,
      'active tab hidden',
    )
    check(
      row.right <= group.left + 1 || row.bottom <= group.top,
      'controls overlap tabs',
    )
    if (width >= 1280) check(group.top < row.bottom, 'unnecessary second row')
    if (width <= 390) check(group.top >= row.bottom, 'controls must wrap')
    const advance = controls.querySelector('button[data-phase]')
    const timer = controls.querySelector('a[aria-label*=" timer:"]')
    if (timer)
      check(
        timer.getBoundingClientRect().right <=
          advance.getBoundingClientRect().left,
        'timer overlaps advance button',
      )
    check(
      advance.scrollWidth <= advance.clientWidth + 1 &&
        advance.scrollHeight <= advance.clientHeight + 1,
      'clipped advance label',
    )
    if (group.width >= 408) check(advance.offsetWidth === 240, 'advance width')
    if (width === 1024 && location.search === '?ready')
      check(
        advance.offsetHeight <= 34,
        'wrapped advance button ' + advance.offsetHeight,
      )
  }
  const breadcrumb = document.querySelector('header [data-slot=breadcrumb]')
  if (breadcrumb) {
    const trail = breadcrumb.getBoundingClientRect()
    const header = breadcrumb.closest('header').getBoundingClientRect()
    check(
      trail.width > 0 &&
        breadcrumb.scrollWidth <= breadcrumb.clientWidth + 1 &&
        trail.top >= header.top &&
        trail.bottom <= header.bottom,
      'clipped breadcrumb',
    )
  }
  const bar = document.querySelector('[data-site-footer]')
  const sticky = document.querySelector('[data-site-sticky]')
  if (sticky) {
    const phone = width < 1024
    check(!!sticky.offsetHeight === phone, 'phone header breakpoint')
    const pinned = document.querySelectorAll('[data-site-sticky]')
    for (const header of pinned)
      if (header.offsetHeight) {
        check(
          parseFloat(getComputedStyle(header).paddingTop) >= top,
          'sticky top padding',
        )
        check(
          parseFloat(getComputedStyle(root).scrollPaddingTop) >=
            header.offsetHeight,
          'sticky focus clearance',
        )
      }
  }
  const app = /\/(play|decklist)$/.test(location.pathname)
  if (app)
    check(
      !!bar === !/guest|closed/.test(location.search),
      'unexpected footer state',
    )
  if (bar) {
    const visible = location.pathname.endsWith('/decklist') || width < 1024
    check(!!bar.offsetHeight === visible, 'footer breakpoint')
    if (visible) {
      const rect = bar.getBoundingClientRect()
      check(
        Math.abs(rect.bottom - height) < 1 &&
          Math.abs(
            bar.firstElementChild.getBoundingClientRect().bottom -
              height +
              bottom,
          ) < 1,
        'footer inset',
      )
      check(
        Math.abs(
          parseFloat(
            getComputedStyle(bar.previousElementSibling).paddingBottom,
          ) +
            bottom -
            rect.height -
            32,
        ) < 1,
        'content clearance',
      )
      check(
        parseFloat(getComputedStyle(root).scrollPaddingBottom) >= rect.height,
        'focus clearance',
      )
    } else
      check(
        parseFloat(getComputedStyle(root).scrollPaddingBottom) === bottom + 8,
        'hidden footer reserve',
      )
  }
  return problems
}

async function openPage(page, size, path) {
  await page.goto('http://layout.test' + path)
  await page.waitForFunction(
    (text) => document.body?.innerText.includes(text),
    cases[path],
  )
  await resize(page, size)
}

async function exercise(page, size, engine) {
  const [width, height, top, right, bottom, left] = size
  const open = (path) => openPage(page, size, path)
  async function overlay(trigger, selector) {
    await trigger.focus()
    await trigger.press('Enter')
    const dialog = page.locator(selector)
    await dialog.waitFor()
    await dialog.evaluate(async (el) => {
      // Radix can replace the opening animation when Popper picks a side.
      await new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      )
      await Promise.allSettled(
        el.getAnimations().map((animation) => animation.finished),
      )
    })
    const bounds = await dialog.boundingBox()
    assert(
      bounds.x >= left - 1 &&
        bounds.x + bounds.width <= width - right + 1 &&
        bounds.y >= top - 1 &&
        bounds.y + bounds.height <= height - bottom + 1,
      selector + ' ' + JSON.stringify(bounds),
    )
    assert(
      await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      'overflow ' + selector,
    )
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    await page.waitForFunction(
      (el) => el === document.activeElement,
      await trigger.elementHandle(),
    )
    return bounds
  }
  const button = (name) => page.getByRole('button', { name, exact: true })
  if (width === 1280) {
    await open('/dev/theme')
    const sheet = await overlay(
      button('Match details').first(),
      '[data-slot=sheet-content]',
    )
    assert(sheet.width <= 384, 'desktop sheet width ' + sheet.width)
    return
  }
  await open('/')
  await overlay(button('Open user menu'), '[role=menu]')
  await open('/admin/conventions')
  await overlay(button('Create new convention'), '[role=dialog]')
  await overlay(button('Open user menu'), '[role=menu]')
  if (width < 768) {
    const trigger = page.locator('header [data-sidebar=trigger]')
    await trigger.click()
    const sheet = page.locator('[data-mobile=true]')
    await sheet.waitFor()
    await sheet.evaluate(async (el) => {
      await Promise.all(
        el.getAnimations().map((animation) => animation.finished),
      )
    })
    const content = await sheet.locator('div.flex.h-full').first().boundingBox()
    assert(
      content.x >= left - 1 &&
        content.y >= top - 1 &&
        content.y + content.height <= height - bottom + 1,
      'sheet',
    )
    await page.keyboard.press('Escape')
  }
  await open('/admin/tournaments/LOCAL/pairings?unpaired')
  await button('Pair player').first().click()
  assert(
    await page
      .getByRole('dialog')
      .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    'manual pairing dialog overflow',
  )
  await overlay(
    page.getByRole('combobox', { name: 'Opponent' }),
    '[role=listbox]',
  )
  const progress = page.locator(
    '[aria-label="Tournament progress"] [data-phase]',
  )
  const blocked = await progress.boundingBox()
  await open('/admin/tournaments/LOCAL/pairings?ready')
  assert.deepEqual(
    await progress.boundingBox(),
    blocked,
    'advance button moved',
  )
  await overlay(progress, '[role=alertdialog]')
  const picker = button('Select round, Round 2')
  await overlay(picker, '[role=menu]')
  await picker.press('Enter')
  await page
    .getByRole('menuitem', { name: 'Round 1', exact: true })
    .press('Enter')
  await button('Select round, Round 1').waitFor()
  const selected = new URL(page.url())
  assert.equal(selected.pathname, '/admin/tournaments/LOCAL/pairings')
  assert.equal(selected.searchParams.get('phase'), '1')
  assert.equal(selected.searchParams.get('round'), '1')
  const sections = page.getByRole('navigation', { name: 'Tournament sections' })
  await sections.getByRole('link', { name: 'Standings' }).click()
  await button('Export CSV').waitFor()
  await button('Select round, Round 1').press('Enter')
  const current = page.getByRole('menuitem', { name: /Round 2/ })
  assert.equal(await current.getAttribute('aria-disabled'), 'true')
  await page.keyboard.press('Escape')
  await sections.getByRole('link', { name: 'Pairings' }).click()
  await button('Pairings settings').waitFor()
  await button('Select round, Round 1').click()
  await current.click()
  await picker.waitFor()
  assert.equal(new URL(page.url()).searchParams.get('round'), '2')

  await open('/tournaments/LOCAL/play')
  const rows = page.locator('section[aria-label=Standings] button')
  const tab = engine === webkit ? 'Alt+Tab' : 'Tab'
  const backTab = 'Shift+' + tab
  const focusedOn = (locator) =>
    locator.evaluate((el) => el === document.activeElement)
  if (width < 1024) {
    await button('Standings').focus()
    await page.keyboard.press('Enter')
    await rows.last().waitFor()
    await page.keyboard.press(backTab)
    assert(await focusedOn(button('Match')), 'reverse to Match navigation')
    await page.keyboard.press(backTab)
    assert(await focusedOn(rows.first()), 'one reverse stop for standings')
  }
  await rows.last().waitFor()
  await rows.nth(1).click()
  await page.keyboard.press('ArrowDown')
  assert(await focusedOn(rows.nth(2)), 'arrow from clicked standing')
  await page.keyboard.press('PageDown')
  assert(await focusedOn(rows.nth(12)), 'page down ten ranks')
  await page.keyboard.press('PageUp')
  assert(await focusedOn(rows.nth(2)), 'page up ten ranks')
  // Advance from a visible row to one immediately behind the footer.
  await rows.nth(11).evaluate((el) => {
    el.focus({ preventScroll: true })
    const footer = document
      .querySelector('[data-site-footer]')
      .getBoundingClientRect()
    scrollBy(
      0,
      el.getBoundingClientRect().bottom -
        (footer.height ? footer.top : innerHeight) +
        4,
    )
  })
  await page.keyboard.press('ArrowDown')
  assert(await focusedOn(rows.nth(12)), 'arrow to next standing')
  const focused = await rows.nth(12).boundingBox()
  const bar = await page.locator('[data-site-footer]').boundingBox()
  assert(
    focused.y + focused.height <= (bar?.y ?? height - bottom) + 1,
    'focus behind footer ' + JSON.stringify(focused),
  )
  await rows.nth(12).evaluate((el) => {
    const pinned = Array.from(
      document.querySelectorAll('[data-site-sticky]'),
    ).find((header) => header.offsetHeight)
    scrollBy(
      0,
      el.getBoundingClientRect().top -
        pinned.getBoundingClientRect().bottom -
        4,
    )
  })
  await page.keyboard.press('ArrowUp')
  assert(await focusedOn(rows.nth(11)), 'arrow to previous standing')
  const previous = await rows.nth(11).boundingBox()
  const header = await page.locator('[data-site-sticky]:visible').boundingBox()
  assert(previous.y >= header.y + header.height - 1, 'focus behind status')
  await page.keyboard.press('End')
  assert(await focusedOn(rows.last()), 'end to last standing')
  await page.keyboard.press('Enter')
  assert.equal(await rows.last().getAttribute('aria-expanded'), 'true')
  const sticky = page.locator('[data-site-sticky]:visible')
  const pinned = await sticky.boundingBox()
  assert(pinned && Math.abs(pinned.y) < 1, 'sticky status')
  const last = await rows.last().boundingBox()
  assert(
    last.y + last.height <= (bar?.y ?? height - bottom) + 1,
    'last standing',
  )
  assert(
    last.x >= left && last.x + last.width <= width - right,
    'standing insets',
  )
  if (width < 1024) {
    await page.keyboard.press(tab)
    assert(await focusedOn(button('Match')), 'tab to fixed navigation')
    await page.keyboard.press(tab)
    await page.keyboard.press(tab)
    assert(await focusedOn(button('More')), 'tab to More')
    await page.keyboard.press('Enter')
    await page.locator('[aria-label="Tournament options"]').waitFor()
    await page.keyboard.press(backTab)
    await page.keyboard.press('Enter')
    await rows.last().waitFor()
    await page.keyboard.press(backTab)
    await page.keyboard.press(backTab)
    assert(await focusedOn(rows.last()), 'return to last focused rank')
    assert.equal(await rows.last().getAttribute('aria-expanded'), 'true')
    const restored = await rows.last().boundingBox()
    assert(restored.y + restored.height <= bar.y + 1, 'return behind footer')
  }
  await open('/tournaments/LOCAL/decklist')
  // Grow the footer without changing the viewport (e.g. text zoom).
  await page.locator('footer').evaluate((el) => {
    el.style.paddingBottom = '52px'
  })
  await page.waitForFunction(
    () =>
      document.querySelector('[data-site-footer]').offsetHeight ===
      parseFloat(
        document.documentElement.style.getPropertyValue('--footer-height'),
      ),
  )
  await page.evaluate(() => window.dispatchEvent(new Event('layout-toast')))
  const toast = page.locator('[data-sonner-toast]')
  await toast.waitFor()
  await page.waitForFunction(() => {
    const notice = document
      .querySelector('[data-sonner-toast]')
      .getBoundingClientRect()
    return (
      notice.bottom <=
      document.querySelector('[data-site-footer]').getBoundingClientRect().top
    )
  })
  const notice = await toast.boundingBox()
  assert(
    notice.x >= left && notice.x + notice.width <= width - right,
    'toast insets',
  )
  await page.getByText('Fan Content Policy').focus()
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight))
  const policy = await page.getByText('Fan Content Policy').boundingBox()
  assert(
    policy.y + policy.height <=
      (await page.locator('[data-site-footer]').boundingBox()).y,
    'last decklist link',
  )
}

// An alert reaches any page, opens the match and clears the phone's tab bar.
async function exerciseAlerts(page) {
  await page.goto('https://layout.test/')
  await page.getByText('Event schedule').waitFor()
  await resize(page, sizes[0])
  const publish = (table) =>
    page.evaluate(
      (detail) =>
        window.dispatchEvent(new CustomEvent('layout-alert', { detail })),
      table,
    )
  const notice = page.locator('[data-sonner-toast][data-removed=false]')
  const view = notice.getByRole('button', { name: 'View match', exact: true })
  await publish(7)
  await notice.getByText('Round 2 · Table 7').waitFor()
  assert.equal(await notice.count(), 1)
  await view.click()
  await page.waitForURL('**/tournaments/LOCAL/play')
  await page.getByRole('button', { name: 'Standings', exact: true }).click()
  await publish(8)
  await notice.getByText('Round 2 · Table 8').waitFor()
  assert.equal(await notice.count(), 1)
  // Wait for the entrance to settle above the tab bar.
  await page.waitForFunction(() => {
    const toast = document.querySelector('[data-sonner-toast]')
    const bar = document.querySelector('[data-site-footer]')
    return (
      toast.getBoundingClientRect().bottom <= bar.getBoundingClientRect().top
    )
  })
  await view.click()
  const match = page.getByRole('button', { name: 'Match', exact: true })
  assert.equal(await match.getAttribute('aria-current'), 'page')
  // Match is on screen now, so the next one is only read out.
  await publish(9)
  await page
    .getByRole('status')
    .filter({ hasText: 'Round 2 · Table 9' })
    .waitFor({ state: 'attached' })
  assert.equal(await notice.count(), 0)
  // The organizer workspace shows none.
  await page.goto('https://layout.test/admin/tournaments/LOCAL/standings')
  await page.getByRole('button', { name: 'My favorites' }).waitFor()
  await publish(11)
  await page.waitForTimeout(500)
  assert.equal(await page.locator('[data-sonner-toast]').count(), 0)
  // An open dialog takes the pointer from the page, but not from the alert.
  await page.goto('https://layout.test/tournaments/LOCAL?decklists')
  await page.getByRole('button', { name: 'Decklists', exact: true }).click()
  await page.getByRole('dialog').waitFor()
  await publish(10)
  await notice.getByText('Round 2 · Table 10').waitFor()
  await view.click({ timeout: 5000 })
  await page.waitForURL('**/tournaments/LOCAL/play')
}

// The phase editor uses crypto.randomUUID, available on secure origins.
async function exerciseCreation(page) {
  await page.goto('https://layout.test/admin')
  const button = (name) => page.getByRole('button', { name, exact: true })
  const create = page.getByRole('link', { name: 'Create new tournament' })
  await create.waitFor()
  await resize(page, sizes[0])
  await page.getByLabel('Sort events').selectOption('startDate-desc')
  await page.getByRole('button', { name: /^Filters/ }).click()
  await page.getByLabel('Filter by city').waitFor()
  await create.click()
  await page.waitForURL('**/admin/tournaments/new')
  await page.getByLabel('Name', { exact: true }).fill('Weekend challenge')
  await page.getByLabel('Start date').fill('2027-05-10T11:00')
  const choose = async (name) => {
    await page.getByLabel('Structure', { exact: true }).click()
    await page.getByRole('option', { name, exact: true }).click()
  }
  const capacity = page.getByLabel('Capacity')
  const format = page.getByLabel('Format', { exact: true })
  await choose('Draft')
  assert.equal(await capacity.inputValue(), '8')
  assert(await capacity.isDisabled())
  assert.equal(await format.innerText(), 'Draft')
  assert(await format.isDisabled())
  await choose('Swiss only')
  assert.equal(await capacity.inputValue(), '32')
  assert.equal(await format.innerText(), 'Standard')
  assert(await format.isEnabled())
  // The structure carries over, and its shared fields keep their values.
  await page.getByRole('tab', { name: 'Advanced' }).click()
  const rounds = page.getByLabel('Total rounds')
  assert.equal(await rounds.inputValue(), '4')
  // Simple can't show an invalid phase setting, so switching goes to it.
  const simple = page.getByRole('tab', { name: 'Simple' })
  await rounds.fill('4.5')
  for (const leave of [() => simple.click(), () => simple.press('Enter')]) {
    await leave()
    await page.waitForFunction(
      (el) => document.activeElement === el,
      await rounds.elementHandle(),
    )
  }
  await rounds.fill('4')
  // Tabbing back past the refused mode doesn't switch to it.
  await simple.focus()
  assert(await rounds.isVisible())
  await button('Add playoff').click()
  const cut = page.getByLabel('Players', { exact: true })
  assert.equal(await cut.inputValue(), '8')
  await cut.fill('1')
  // The action stays reachable from the top of a form taller than the
  // viewport. An invalid field scrolls into view above it.
  await page.locator('[data-slot=admin-view]').evaluate((el) => {
    el.scrollTop = 0
  })
  const submit = button('Create')
  const bar = await submit.locator('..').boundingBox()
  assert(bar.y + bar.height <= sizes[0][1] - sizes[0][4])
  await submit.click()
  assert(await cut.evaluate((el) => el.validity.rangeUnderflow))
  await page.waitForFunction(
    (el) => document.activeElement === el,
    await cut.elementHandle(),
  )
  // WebKit can scroll again just after the focus, so measure where it settles.
  await page.waitForTimeout(300)
  const field = await cut.boundingBox()
  assert(field.y >= 0 && field.y + field.height <= bar.y, 'field behind bar')
  // Leaving with unsaved edits asks first.
  const cancel = page.getByRole('link', { name: 'Cancel', exact: true })
  page.once('dialog', (dialog) => dialog.dismiss())
  await cancel.click()
  assert.equal(await cut.inputValue(), '1')
  page.once('dialog', (dialog) => dialog.accept())
  await cancel.click()
  await create.waitFor()
}

async function run(engine) {
  const browser = await launch(engine)
  const errors = []
  const fail = (message) => {
    errors.push(message)
    console.error(message)
  }
  try {
    if (process.argv.includes('--focus')) {
      const { checkFocus } = await import('./focus.mjs')
      await checkFocus(browser, [sizes[0], sizes[2], sizes[7]], serve, resize)
      console.log(engine.name(), browser.version(), 'focus checks passed')
      return
    }
    const page = await browser.newPage({
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    })
    page.setDefaultTimeout(4500)
    page.on('pageerror', (err) => fail(page.url() + ' ' + err.message))
    await page.route('**/*', serve)
    if (motion) {
      await checkMotion(page, [sizes[0], sizes[2], sizes[7]], openPage)
      assert.deepEqual(errors, [])
      console.log(engine.name(), browser.version(), 'motion checks passed')
      return
    }
    for (const [path, label] of Object.entries(cases)) {
      try {
        await page.goto(
          (path.endsWith('?review') ? 'https' : 'http') +
            '://layout.test' +
            path,
        )
        await page.waitForFunction(
          (text) => document.body?.innerText.includes(text),
          label,
        )
        assert.match(
          await page.locator('meta[name=viewport]').getAttribute('content'),
          originalViewport
            ? /^width=device-width, initial-scale=1$/
            : /viewport-fit=cover/,
        )
        for (const colorScheme of ['dark', 'light']) {
          await page.emulateMedia({ colorScheme })
          await page.waitForFunction(
            (theme) => document.documentElement.classList.contains(theme),
            colorScheme,
          )
          if (
            /^\/admin\/tournaments\/LOCAL\/(registrations|pairings|standings)(\?(review|roster))?$/.test(
              path,
            )
          ) {
            const filter = page.getByRole('button', {
              name: 'My favorites',
              exact: true,
            })
            await filter.press('Space')
            assert.equal(await filter.getAttribute('aria-pressed'), 'true')
            if (path.endsWith('?roster')) {
              assert.equal(await page.locator('tbody tr').count(), 1)
              assert.match(
                await page.locator('tbody').innerText(),
                /Casey Player/,
              )
              assert.equal(
                await page
                  .getByRole('button', {
                    name: 'Download confirmed roster (CSV)',
                  })
                  .count(),
                1,
              )
              const sections = page.getByRole('navigation', {
                name: 'Tournament sections',
              })
              assert.equal(await sections.getByRole('link').count(), 3)
              assert.equal(
                await sections
                  .getByLabel('2 registrations awaiting review')
                  .count(),
                1,
              )
              assert.equal(
                await sections
                  .getByRole('link', { name: /^(Pairings|Timer|Standings)$/ })
                  .count(),
                0,
              )
            }
            if (path.endsWith('?review')) {
              assert.equal(await page.locator('tbody tr').count(), 12)
              const dialog = page.getByRole('dialog')
              const browse = page.getByRole('button', { name: 'Browse ranks' })
              await browse.press('Enter')
              await dialog.waitFor()
              const ranks = dialog.locator('ol li button')
              assert.equal(await ranks.count(), 12)
              assert.equal(
                await dialog.getByText('Unranked entrant').count(),
                0,
              )
              await ranks.first().focus()
              for (const [key, rank] of [
                ['PageDown', 22],
                ['End', 24],
                ['ArrowUp', 22],
                ['Home', 2],
                ['ArrowDown', 4],
              ]) {
                await page.keyboard.press(key)
                assert(
                  await dialog
                    .getByRole('button', {
                      name: `Rank ${rank} Player ${rank} 1–0–0 3`,
                      exact: true,
                    })
                    .evaluate((el) => el === document.activeElement),
                  'Focus on filtered rank ' + rank,
                )
              }
              await page.keyboard.press('Space')
              assert.equal(
                await ranks.nth(1).getAttribute('aria-expanded'),
                'true',
              )
              await page.keyboard.press('Escape')
              await dialog.waitFor({ state: 'hidden' })
              assert(
                await browse.evaluate((el) => el === document.activeElement),
              )
              const search = page.getByRole('searchbox', {
                name: 'Search players',
              })
              await search.fill('Player 24')
              assert.equal(await page.locator('tbody tr').count(), 1)
              for (const name of ['Review standings', 'Print']) {
                await page
                  .getByRole('button', { name, exact: true })
                  .press('Enter')
                await dialog.waitFor()
                const review = name === 'Review standings'
                const entries = dialog.locator(
                  review ? 'ol li button' : 'tbody tr',
                )
                assert.equal(await entries.count(), 24)
                assert.doesNotMatch(await dialog.innerHTML(), /favorite/i)
                assert.equal(
                  await dialog.getByText('Unranked entrant').count(),
                  review ? 1 : 0,
                )
                if (review) {
                  await entries.first().press('End')
                  assert(
                    await entries
                      .last()
                      .evaluate((el) => el === document.activeElement),
                  )
                  await entries.last().press('Space')
                  assert.equal(
                    await entries.last().getAttribute('aria-expanded'),
                    'true',
                  )
                }
                await page.keyboard.press('Escape')
                await dialog.waitFor({ state: 'hidden' })
              }
              await search.fill('')
            }
            if (path.endsWith('standings'))
              assert.equal(await page.locator('tbody tr').count(), 1)
            if (path.endsWith('pairings'))
              assert.match(
                await page.locator('tbody').innerText(),
                /Avery Player/,
              )
            await filter.press('Enter')
            assert.equal(await filter.getAttribute('aria-pressed'), 'false')
            if (path.endsWith('?roster'))
              assert.match(
                await page.locator('tbody').innerText(),
                /Waitlist ticket 9/,
              )
          }
          for (const size of sizes) {
            await resize(page, size)
            const issues = await page.evaluate(checkLayout, size)
            if (issues.length)
              fail([path, colorScheme, size[0], ...issues].join(' '))
          }
        }
      } catch (err) {
        fail(
          path +
            ' ' +
            err.message +
            ' ' +
            (await page.locator('body').innerText()).slice(-180),
        )
      }
    }

    await exerciseCreation(page)
    await exerciseAlerts(page)
    for (const [index, size] of [
      sizes[0],
      sizes[1],
      sizes[2],
      sizes[6],
      sizes[10],
    ].entries()) {
      await page.emulateMedia({ colorScheme: index % 2 ? 'dark' : 'light' })
      try {
        await exercise(page, size, engine)
      } catch (err) {
        fail(
          engine.name() +
            ' ' +
            page.url() +
            ' ' +
            size[0] +
            ' ' +
            err.stack.slice(0, 600),
        )
      }
    }
  } finally {
    await browser.close()
  }
  assert.equal(errors.length, 0, engine.name() + ' failures')
  console.log(
    engine.name(),
    originalViewport ? 'original viewport' : 'viewport-fit=cover',
    Object.keys(cases).length,
    'states ×',
    sizes.length,
    'sizes × 2 themes passed',
  )
}
if (motion) {
  for (const engine of [chromium, webkit]) await run(engine)
} else await Promise.all([chromium, webkit].map(run))
