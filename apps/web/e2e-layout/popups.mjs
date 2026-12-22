import assert from 'node:assert/strict'
import { sample } from './sample.mjs'

export const overview = [
  ['Copy event', 'Copy event', 'New date'],
  ['QR code', 'Join QR code', 'Close'],
]
export const status = ['Filter by status', 'Status filter', 'Pending review']
export const filtered = ['Status: Confirmed', 'Status filter', 'Pending review']
export const unpaired = [
  ['Print', 'Print preview', 'Close'],
  ['Change table', 'Change table', 'Current table'],
]
export const ready = [['Print', 'Print preview', 'By last name']]
export const settings = [
  ['Link', 'Edit link', 'Link URL'],
  [
    'Cancel event',
    'Cancel Friday Night Championship?',
    'Keep event',
    'alertdialog',
  ],
]

async function focus(page, el) {
  await page.waitForFunction((node) => node.matches(':focus-visible'), el)
  const visible = await el.evaluate((node) => {
    const { x, y, width, height } = node.getBoundingClientRect()
    return (
      parseFloat(getComputedStyle(node).outlineWidth) >= 2 &&
      node.contains(document.elementFromPoint(x + width / 2, y + height / 2))
    )
  })
  assert(
    visible,
    'Missing outline or obscured focus: ' +
      (await el.evaluate((node) => node.outerHTML.slice(0, 180))),
  )
  const outline = await el.evaluate(sample, 'outline')
  assert(outline.ratio >= 3, JSON.stringify(outline))
  return outline.ratio.toFixed(2)
}

export async function checkPopup(
  page,
  [name, title, first, role = 'dialog', nested = []],
  scan,
  childDialog = false,
) {
  // Keep the same handle even while a modal hides the trigger from the AX tree.
  const trigger = await page
    .getByRole('button', { name, exact: true })
    .elementHandle()
  assert.equal(await trigger.getAttribute('aria-haspopup'), 'dialog')
  const id = await trigger.getAttribute('aria-controls')
  assert(id && !/\s/.test(id), name)
  const target = page.locator('[id="' + id + '"]')
  async function closed() {
    assert.equal(await trigger.getAttribute('aria-expanded'), 'false')
    assert.equal(await trigger.getAttribute('aria-controls'), id)
    assert.equal(await target.count(), 0)
  }
  await closed()
  await trigger.scrollIntoViewIfNeeded()
  await trigger.press('Enter')
  const dialog = page.getByRole(role, { name: title, exact: true })
  await dialog.waitFor()
  assert.equal(await target.count(), 1)
  assert.equal(await dialog.getAttribute('id'), id)
  assert.equal(await trigger.getAttribute('aria-controls'), id)
  assert.equal(await trigger.getAttribute('aria-expanded'), 'true')
  const initial = dialog
    .getByLabel(first, { exact: true })
    .and(page.locator('button, input'))
    .or(dialog.getByRole('button', { name: first, exact: true }))
    .or(dialog.getByRole('combobox', { name: first, exact: true }))
    .or(dialog.getByRole('region', { name: first, exact: true }))
  const entry = await focus(page, await initial.elementHandle())
  const { failures, review } = await dialog.evaluate(scan)
  console.log('Open', name, id, title, first, { failures, review })
  assert.deepEqual(failures, [])
  // Radix points at an unmounted dialog while closed. Allow only the
  // specified child triggers and verify the target and focus of each.
  const children = new Set(nested.map(([trigger]) => trigger))
  for (const finding of review) {
    // A second modal can prevent axe from resolving the background of
    // its description. Measure the actual visible surface in that case.
    if (childDialog && finding.rule === 'color-contrast') {
      const description = dialog.locator(finding.target)
      assert.equal(
        await description.getAttribute('data-slot'),
        'alert-dialog-description',
      )
      assert(
        await description.evaluate((node) => {
          const { x, y, width, height } = node.getBoundingClientRect()
          return node.contains(
            document.elementFromPoint(x + width / 2, y + height / 2),
          )
        }),
      )
      const color = await description.evaluate(sample)
      assert(color.ratio >= 4.5, JSON.stringify(color))
      console.log('Dialog description contrast', name, color.ratio)
      continue
    }
    assert.equal(finding.rule, 'aria-valid-attr-value')
    assert(children.delete(finding.control), JSON.stringify(finding))
  }
  for (const child of nested) await checkPopup(page, child, scan, true)
  await page.keyboard.press('Escape')
  await target.waitFor({ state: 'detached' })
  const exit = await focus(page, trigger)
  await closed()
  console.log('Popup focus', name, entry, exit)
}
