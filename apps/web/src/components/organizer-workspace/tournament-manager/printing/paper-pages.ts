// WebKit doesn't reliably repeat a table header across physical pages.
// Measure the preview at the same width used on paper and copy whole rows
// under a fresh header. Use A4's narrower width and Letter's shorter height,
// allowing for printer margins and rounding between CSS and printer units.
const PAGE_HEIGHT = 245 * (96 / 25.4)

export function paperPages(sheet: HTMLTableElement) {
  const pages = document.createDocumentFragment()
  const heading = sheet.tHead!
  const available = PAGE_HEIGHT - heading.offsetHeight
  let body: HTMLTableSectionElement | undefined
  let used = 0
  for (const row of Array.from(sheet.tBodies[0].rows)) {
    const height = row.offsetHeight
    if (!body || used + height > available) {
      const page = document.createElement('section')
      const table = sheet.cloneNode(false) as HTMLTableElement
      table.append(heading.cloneNode(true))
      body = table.createTBody()
      page.append(table)
      pages.append(page)
      used = 0
    }
    body.append(row.cloneNode(true))
    used += height
  }
  return pages
}
