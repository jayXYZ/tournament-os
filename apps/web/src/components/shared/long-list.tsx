import { useRef } from 'react'
import type { ReactNode, SyntheticEvent } from 'react'
import { cn } from '@/lib/utils'

// Skipping rows one by one costs the browser nearly as much as drawing them.
const GROUP = 50
// Most events fit under this, and have nothing worth skipping.
const SKIP_FROM = 100

// A list for a whole field of players. Every row stays on the page, so browser
// Find, Tab and live updates work as in any list, but the browser skips the
// layout and paint of groups of rows outside the view (content-visibility).
// Chromium leaves those out of the accessibility tree until they are near, so
// each row gives its place in the whole list.
export function LongList<T>({
  items,
  getKey,
  rowHeight,
  className,
  groupClassName,
  rowClassName,
  betweenClassName,
  children,
}: {
  items: ReadonlyArray<T>
  getKey: (item: T) => string
  // The usual height in CSS pixels, with the gap to the next row. It stands in
  // for a skipped row, so the scrollbar is only as steady as this is close.
  rowHeight: number
  className?: string
  // A skipped group clips its contents. Give it room for focus outlines.
  groupClassName?: string
  rowClassName?: string
  // The line or gap above every row but the first.
  betweenClassName?: string
  children: (item: T) => ReactNode
}) {
  // React replaces a row's elements when the row changes group, which would
  // drop its focus and leave a dialog it opened nowhere to return focus to. So
  // the groups are laid out around the last row used, which never changes group.
  const used = useRef<{ key: string; group: number; offset: number } | null>(
    null,
  )
  let first = 0
  let firstGroup = 0
  if (used.current) {
    const { key, group, offset } = used.current
    const index = items.findIndex((item) => getKey(item) === key)
    if (index >= 0) {
      const before = Math.ceil((index - offset) / GROUP)
      first = index - offset - before * GROUP
      firstGroup = group - before
    }
  }

  // WebKit does not focus a button that is clicked.
  function use({ target }: SyntheticEvent) {
    const row = (target as Element).closest('[role=listitem]')
    if (!row) return
    const index = Number(row.getAttribute('aria-posinset')) - 1
    used.current = {
      key: getKey(items[index]),
      group: firstGroup + Math.floor((index - first) / GROUP),
      offset: (index - first) % GROUP,
    }
  }

  const skip = items.length > SKIP_FROM
  const groups = []
  for (let at = first; at < items.length; at += GROUP) {
    const start = Math.max(at, 0)
    const rows = items.slice(start, at + GROUP)
    groups.push(
      <div
        key={firstGroup + (at - first) / GROUP}
        className={cn(skip && '[content-visibility:auto]', groupClassName)}
        style={
          skip
            ? { containIntrinsicBlockSize: `auto ${rows.length * rowHeight}px` }
            : undefined
        }
      >
        {rows.map((item, i) => (
          <div
            key={getKey(item)}
            role="listitem"
            aria-posinset={start + i + 1}
            aria-setsize={items.length}
            className={cn(start + i > 0 && betweenClassName, rowClassName)}
          >
            {children(item)}
          </div>
        ))}
      </div>,
    )
  }
  return (
    <div role="list" className={className} onFocus={use} onClickCapture={use}>
      {groups}
    </div>
  )
}
