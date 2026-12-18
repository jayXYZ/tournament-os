// For plain, solid backgrounds only. Let Chromium composite translucent
// surfaces and convert CSS colors (including display-p3 and oklch) to sRGB.
export function sample(el, pseudo) {
  const ctx = document
    .createElement('canvas')
    .getContext('2d', { willReadFrequently: true })
  const { Color, getContrast } = window.axe.commons.color
  function paint(css) {
    ctx.fillStyle = css
    ctx.fillRect(0, 0, 1, 1)
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
    return new Color(r, g, b, 1)
  }
  const layers = []
  const outset =
    pseudo === 'outline' && parseFloat(getComputedStyle(el).outlineOffset) > 0
  for (
    let node = outset ? el.parentElement : el;
    node;
    node = node.parentElement
  ) {
    const style = getComputedStyle(node)
    if (style.backgroundImage !== 'none' || style.opacity !== '1')
      throw Error('Check surface manually ' + node.outerHTML.slice(0, 140))
    layers.unshift(style.backgroundColor)
  }
  const bg = ['white', ...layers].map(paint).at(-1)
  const color =
    pseudo === 'outline'
      ? getComputedStyle(el).outlineColor
      : getComputedStyle(el, pseudo).color
  const fg = paint(color)
  return {
    ratio: getContrast(bg, fg),
    fg: color,
    layers: layers.filter((c) => c !== 'rgba(0, 0, 0, 0)'),
  }
}
