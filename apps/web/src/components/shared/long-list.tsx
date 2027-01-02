import { useLayoutEffect, useRef } from 'react'
import type { FocusEvent, ReactNode } from 'react'
import { cn } from '@/lib/utils'

// Skipping rows one by one costs the browser nearly as much as drawing them.
const GROUP = 50
// Most events fit under this, and have nothing worth skipping.
const SKIP_FROM = 100
const CONTROLS = 'a[href], button'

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
  const list = useRef<HTMLDivElement>(null)
  // A live update can move the focused row into another group, which replaces
  // its elements. React sends no blur for that, so this still names the row.
  const focused = useRef<{ key: string; control: number } | null>(null)
  useLayoutEffect(() => {
    const last = focused.current
    if (!last || document.activeElement !== document.body) return
    focused.current = null
    const index = items.findIndex((item) => getKey(item) === last.key)
    list.current
      ?.querySelector(`[aria-posinset="${index + 1}"]`)
      ?.querySelectorAll<HTMLElement>(CONTROLS)
      .item(last.control)
      .focus({ preventScroll: true })
  }, [items])

  function onFocus({ target }: FocusEvent<HTMLElement>) {
    const row = target.closest('[role=listitem]')
    if (!row) return
    focused.current = {
      key: getKey(items[Number(row.getAttribute('aria-posinset')) - 1]),
      control: [...row.querySelectorAll(CONTROLS)].indexOf(target),
    }
  }

  const skip = items.length > SKIP_FROM
  const groups = []
  for (let start = 0; start < items.length; start += GROUP) {
    const rows = items.slice(start, start + GROUP)
    groups.push(
      <div
        key={start}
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
    <div
      ref={list}
      role="list"
      className={className}
      onFocus={onFocus}
      onBlur={() => (focused.current = null)}
    >
      {groups}
    </div>
  )
}
