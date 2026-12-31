import assert from 'node:assert/strict'
import { expect } from '@playwright/test'

// Compare rendered pixels instead of reconstructing layers. Chromium applies
// the alpha, gradients, dots, opacity and CSS filters. A probe stylesheet
// hides the glyphs, then paints their color over the same surface.

// Stay inside hairlines drawn over the element's own background.
function box({ x, y, right, bottom }) {
  const inset = Math.min(right - x, bottom - y) > 12 ? 3 : 0
  const left = Math.ceil(x + inset)
  const top = Math.ceil(y + inset)
  return {
    x: left,
    y: top,
    width: Math.floor(right - inset) - left,
    height: Math.floor(bottom - inset) - top,
  }
}

async function shoot(page, clip) {
  assert(clip.width > 0 && clip.height > 0, JSON.stringify(clip))
  const png = await page.screenshot({ clip, scale: 'css', animations: 'allow' })
  return png.toString('base64')
}

async function probe(target, css) {
  await target.evaluate((el, text) => {
    el.dataset.probe = ''
    let style = document.querySelector('style[data-probe-style]')
    if (!style) {
      style = document.createElement('style')
      style.dataset.probeStyle = ''
      document.head.append(style)
    }
    style.textContent =
      '[data-probe],[data-probe] *{transition:none!important}' + text
  }, css)
}

async function clear(target) {
  await target.evaluate((el) => {
    delete el.dataset.probe
    document.querySelector('style[data-probe-style]')?.remove()
  })
}

export async function ready(target) {
  await target.waitFor()
  await target.scrollIntoViewIfNeeded()
  await target.evaluate((el) =>
    Promise.allSettled(
      document
        .getAnimations()
        .filter(
          (a) =>
            a.effect?.target?.contains(el) &&
            a.effect.getComputedTiming().endTime < Infinity,
        )
        .map((a) => a.finished),
    ),
  )
}

// The lowest contrast between an element's ink and any pixel behind it.
export async function ink(
  page,
  target,
  { placeholder = false, value = false } = {},
) {
  await ready(target)
  const { rect, color, image, size, weight } = await target.evaluate(
    (el, [pseudo, field]) => {
      const style = getComputedStyle(el)
      const text = getComputedStyle(el, pseudo)
      const own = el.getBoundingClientRect()
      let bounds = own
      if (!pseudo && !field && !(el instanceof SVGElement)) {
        const range = document.createRange()
        range.selectNodeContents(el)
        bounds = range.getBoundingClientRect()
      } else if (pseudo || field) {
        const x = bounds.x + parseFloat(style.paddingLeft)
        bounds = new DOMRect(x, bounds.y + 6, 24, bounds.height - 12)
      }
      return {
        // Tight line heights let the text's line box outgrow the element.
        rect: {
          x: Math.max(bounds.x, own.x),
          y: Math.max(bounds.y, own.y),
          right: Math.min(bounds.right, own.right),
          bottom: Math.min(bounds.bottom, own.bottom),
        },
        color: text.color,
        image: style.backgroundImage,
        size: parseFloat(text.fontSize),
        weight: Number(text.fontWeight),
      }
    },
    [placeholder ? '::placeholder' : undefined, value],
  )
  const clip = box(rect)
  const hidden =
    '[data-probe],[data-probe] *,[data-probe]::placeholder{color:transparent!important;caret-color:transparent!important}'
  const layer = `linear-gradient(${color},${color})`
  try {
    await probe(target, hidden)
    const under = await shoot(page, clip)
    await probe(
      target,
      `${hidden}[data-probe]{background-image:${layer}${image === 'none' ? '' : ',' + image}!important}`,
    )
    const over = await shoot(page, clip)
    const result = await page.evaluate(compareInk, [under, over])
    return { ...result, size, weight }
  } finally {
    await clear(target)
  }
}

async function compareInk(shots) {
  const [under, over] = await Promise.all(
    shots.map(async (png) => {
      const image = new Image()
      image.src = 'data:image/png;base64,' + png
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      ctx.drawImage(image, 0, 0)
      return ctx.getImageData(0, 0, image.width, image.height).data
    }),
  )
  const { Color, getContrast } = window.axe.commons.color
  const pairs = new Map()
  for (let i = 0; i < under.length; i += 4) {
    const bg = [...under.slice(i, i + 3)]
    const fg = [...over.slice(i, i + 3)]
    pairs.set(bg + '/' + fg, [bg, fg])
  }
  let worst
  for (const [bg, fg] of pairs.values()) {
    const ratio = getContrast(new Color(...bg, 1), new Color(...fg, 1))
    if (!worst || ratio < worst.ratio) worst = { ratio, bg, fg }
  }
  return { ...worst, surfaces: pairs.size }
}

// Render the focused control with and without its indicator. The difference
// isolates every indicator pixel, including clipped or covered sections.
export async function ring(
  page,
  target,
  { surface = target, pseudo, tooltip, focused, hide: decor } = {},
) {
  // Programmatic focus stays visible after keyboard input. Leave a control
  // that the keyboard already reached or holds where it is.
  if (!focused) {
    await ready(target)
    await page.keyboard.press('Tab')
    await target.focus()
  }
  assert(
    await target.evaluate(
      (el) => el === document.activeElement && el.matches(':focus-visible'),
    ),
    'Missing keyboard focus',
  )
  // The arrow of an open tooltip touches the outline. Escape dismisses it.
  if (tooltip) {
    // Focus can also scroll the page, which closes the tooltip by itself.
    await page.evaluate(
      () =>
        new Promise((done) => requestAnimationFrame(() => setTimeout(done))),
    )
    if (await page.getByRole('tooltip').count())
      await page.keyboard.press('Escape')
    await expect(page.getByRole('tooltip')).toHaveCount(0)
  }
  const shape = await surface.evaluate((el, name) => {
    const style = getComputedStyle(el, name)
    let { x, y, width, height } = el.getBoundingClientRect()
    if (name) {
      x += parseFloat(style.left)
      y += parseFloat(style.top)
      width = parseFloat(style.width)
      height = parseFloat(style.height)
    }
    const outline =
      style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0
    const inset = style.getPropertyValue('--tw-ring-inset').trim() === 'inset'
    return {
      x,
      y,
      width,
      height,
      kind: outline ? style.outlineStyle : 'shadow',
      stroke: outline ? parseFloat(style.outlineWidth) : 2,
      offset: outline ? parseFloat(style.outlineOffset) : inset ? -2 : 0,
      radius: parseFloat(style.borderTopLeftRadius) || 0,
      color: outline
        ? style.outlineColor
        : style.getPropertyValue('--tw-ring-color'),
      filtered: style.filter !== 'none',
      viewport: [innerWidth, innerHeight],
    }
  }, pseudo)
  const pad = 7
  const left = Math.max(0, Math.floor(shape.x) - pad)
  const top = Math.max(0, Math.floor(shape.y) - pad)
  const clip = {
    x: left,
    y: top,
    width:
      Math.min(shape.viewport[0], Math.ceil(shape.x + shape.width) + pad) -
      left,
    height:
      Math.min(shape.viewport[1], Math.ceil(shape.y + shape.height) + pad) -
      top,
  }
  // Neighboring glyphs, such as text beside an inline control, are not a
  // surface that the indicator has to stand out from.
  const base =
    'body *{-webkit-text-fill-color:transparent!important}' +
    (decor ? `${decor}{visibility:hidden!important}` : '')
  // Linux paints a native outline in its own color, so remove that one.
  const hide =
    {
      shadow: '--tw-ring-color:transparent',
      auto: 'outline-style:none',
    }[shape.kind] ?? 'outline-color:transparent'
  try {
    await probe(surface, base)
    const shown = await shoot(page, clip)
    await probe(
      surface,
      `${base}[data-probe]${pseudo ?? ''}{${hide}!important}`,
    )
    const hidden = await shoot(page, clip)
    const result = await page.evaluate(comparePerimeter, {
      shots: [hidden, shown],
      shape: { ...shape, x: shape.x - left, y: shape.y - top },
    })
    return { ...result, kind: shape.kind, color: shape.color }
  } finally {
    await clear(surface)
  }
}

async function comparePerimeter({ shots, shape }) {
  let width, height
  const [before, after] = await Promise.all(
    shots.map(async (png) => {
      const image = new Image()
      image.src = 'data:image/png;base64,' + png
      await image.decode()
      const canvas = document.createElement('canvas')
      width = canvas.width = image.width
      height = canvas.height = image.height
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      ctx.drawImage(image, 0, 0)
      return ctx.getImageData(0, 0, width, height).data
    }),
  )
  const swatch = document
    .createElement('canvas')
    .getContext('2d', { willReadFrequently: true })
  const probe = document.createElement('i')
  probe.style.color = shape.color
  document.body.append(probe)
  swatch.fillStyle = getComputedStyle(probe).color
  probe.remove()
  swatch.fillRect(0, 0, 1, 1)
  let data = swatch.getImageData(0, 0, 1, 1).data
  // A filter also recolors the outline. Use the color it paints most often.
  if (shape.filtered) {
    const counts = new Map()
    for (let i = 0; i < after.length; i += 4) {
      const rgb = after.slice(i, i + 3).join()
      if (rgb !== before.slice(i, i + 3).join())
        counts.set(rgb, (counts.get(rgb) ?? 0) + 1)
    }
    const [[rgb]] = [...counts].sort((a, b) => b[1] - a[1])
    data = [...rgb.split(',').map(Number), 255]
  }
  const alpha = data[3] / 255
  const { Color, getContrast } = window.axe.commons.color
  const at = (pixels, x, y) => {
    const i = (y * width + x) * 4
    return [pixels[i], pixels[i + 1], pixels[i + 2]]
  }
  // Fraction of a pixel painted by the indicator, including antialiasing.
  const cover = (x, y) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return 0
    const from = at(before, x, y)
    const to = at(after, x, y)
    const full = from.map((c, i) => c + (data[i] - c) * alpha)
    const span = full.map((c, i) => c - from[i])
    const length = span.reduce((sum, c) => sum + c * c, 0)
    if (length < 9) return 0
    const part = span.reduce((sum, c, i) => sum + c * (to[i] - from[i]), 0)
    return Math.max(0, Math.min(1, part / length))
  }
  const { stroke, offset } = shape
  const center = offset + stroke / 2
  const w = shape.width + center * 2
  const h = shape.height + center * 2
  const limit = Math.min(shape.width, shape.height) / 2
  const base = Math.min(shape.radius, limit)
  const r = base ? Math.max(0, base + center) : 0
  let painted = 0
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) painted += cover(x, y)
  const expected = stroke * (2 * (w + h) - (8 - 2 * Math.PI) * r)
  const contrast = (a, b) => getContrast(new Color(...a, 1), new Color(...b, 1))
  const result = { outer: Infinity, inner: Infinity, thinnest: Infinity }
  const x0 = shape.x - center
  const y0 = shape.y - center
  const range = (start, end) => {
    const from = Math.ceil(start + r + 1)
    const to = Math.floor(end - r - 2)
    if (from > to) return [Math.floor((start + end) / 2)]
    return Array.from({ length: to - from + 1 }, (_, i) => from + i)
  }
  // Walk across each edge to the first unpainted neighbor on either side.
  function cross(point, out) {
    const step = (n) => point(n * out)
    const cells = Array.from({ length: 13 }, (_, i) => i - 6)
    const total = cells.reduce((sum, n) => sum + cover(...step(n)), 0)
    result.thinnest = Math.min(result.thinnest, total)
    const solid = cells.filter((n) => cover(...step(n)) > 0.9)
    if (!solid.length) {
      result.outer = result.inner = 1
      return
    }
    const color = at(after, ...step(solid[0]))
    for (const [side, start, move] of [
      ['outer', Math.max(...solid), 1],
      ['inner', Math.min(...solid), -1],
    ]) {
      let n = start + move
      while (cover(...step(n)) > 0.05 && Math.abs(n) < 7) n += move
      const [x, y] = step(n)
      if (x < 0 || y < 0 || x >= width || y >= height) continue
      result[side] = Math.min(result[side], contrast(color, at(after, x, y)))
    }
  }
  for (const x of range(x0, x0 + w)) {
    cross((n) => [x, Math.floor(y0) + n], -1)
    cross((n) => [x, Math.floor(y0 + h) + n], 1)
  }
  for (const y of range(y0, y0 + h)) {
    cross((n) => [Math.floor(x0) + n, y], -1)
    cross((n) => [Math.floor(x0 + w) + n, y], 1)
  }
  return { ...result, coverage: painted / expected, stroke }
}
