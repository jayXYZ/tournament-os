import assert from 'node:assert/strict'

// Use the actual painted surface. The well has a translucent gradient,
// the selected pill a negative-z ::before, and hover another background.
// Read flat pixels above and below each text run, including the count.
async function readTabs(list, png) {
  const image = new Image()
  image.src = 'data:image/png;base64,' + png
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(image, 0, 0)
  const { Color, getContrast } = window.axe.commons.color
  const left = Math.floor(list.getBoundingClientRect().left)
  function pixel(x, y) {
    return [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3)
  }
  function contrast(bg, css) {
    ctx.fillStyle = 'rgb(' + bg.join(' ') + ')'
    ctx.fillRect(0, 0, 1, 1)
    ctx.fillStyle = css
    ctx.fillRect(0, 0, 1, 1)
    const fg = pixel(0, 0)
    return { fg, ratio: getContrast(new Color(...bg, 1), new Color(...fg, 1)) }
  }
  return [...list.querySelectorAll('[role=tab]')].map((tab) => {
    const style = getComputedStyle(tab)
    const runs = [...tab.childNodes].map((node) => {
      const range = document.createRange()
      range.selectNodeContents(node)
      const box = range.getBoundingClientRect()
      const x = Math.floor(box.x + box.width / 2) - left
      const bg = pixel(x, 5)
      if (!box.width || bg.join() !== pixel(x, image.height - 6).join())
        throw Error('Check layered tab surface: ' + tab.innerText)
      const el = node.nodeType === Node.TEXT_NODE ? tab : node
      const ink = getComputedStyle(el)
      if (
        (el !== tab &&
          (ink.backgroundImage !== 'none' ||
            ink.backgroundColor !== 'rgba(0, 0, 0, 0)')) ||
        ink.opacity !== '1' ||
        ink.filter !== 'none' ||
        ink.textShadow !== 'none'
      )
        throw Error('Check composited text: ' + tab.innerText)
      return {
        text: node.textContent.trim(),
        bg,
        ...contrast(bg, ink.webkitTextFillColor),
      }
    })
    return {
      selected: tab.ariaSelected === 'true',
      hover: tab.matches(':hover'),
      pill: getComputedStyle(tab, '::before').backgroundColor,
      runs,
      focus: tab.matches(':focus-visible') && {
        width: parseFloat(style.outlineWidth),
        ...contrast(runs[0].bg, style.outlineColor),
      },
    }
  })
}

export async function measureTabs(page, labels, selected = 0) {
  const list = page.getByRole('tablist')
  await list.evaluate((el) =>
    Promise.allSettled(
      el
        .getAnimations({ subtree: true })
        .filter((a) => a instanceof CSSTransition)
        .map((a) => a.finished),
    ),
  )
  const png = await list.screenshot({ scale: 'css' })
  const tabs = await list.evaluate(readTabs, png.toString('base64'))
  console.log('Tabs', JSON.stringify(tabs))
  assert.deepEqual(
    tabs.map((tab) => tab.runs.map((run) => run.text)),
    labels,
  )
  assert.deepEqual(
    tabs.map((tab) => tab.selected),
    [selected === 0, selected === 1],
  )
  for (const tab of tabs) {
    for (const run of tab.runs) assert(run.ratio >= 4.5, JSON.stringify(run))
  }
  return tabs
}

// The previous-submission picker and paste preview are inline. Measure
// the tabs there too, then exercise selection independently of those scans.
export async function exerciseTabs(page, labels) {
  const tabs = page.getByRole('tab')
  await page.mouse.move(0, 0)
  // Focus the selected trigger, then use Radix automatic activation.
  await page.getByRole('tab', { selected: true }).focus()
  for (const [i, key] of ['Home', 'ArrowRight'].entries()) {
    await page.keyboard.press(key)
    await tabs
      .nth(i)
      .and(page.locator(':focus-visible[aria-selected=true]'))
      .waitFor()
    for (const hover of [-1, 0, 1]) {
      if (hover >= 0) await tabs.nth(hover).hover()
      const result = await measureTabs(page, labels, i)
      assert.deepEqual(
        result.map((t) => t.hover),
        [hover === 0, hover === 1],
      )
      const { focus } = result[i]
      assert(focus.width >= 2 && focus.ratio >= 3, JSON.stringify(focus))
    }
    await page.mouse.move(0, 0)
  }
}
