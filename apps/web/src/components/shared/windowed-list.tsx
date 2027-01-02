import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import {
  defaultRangeExtractor,
  useVirtualizer,
  useWindowVirtualizer,
} from '@tanstack/react-virtual'
import type { Range, Virtualizer } from '@tanstack/react-virtual'
import type { FocusEvent, Ref, RefObject } from 'react'
import type { ListProps } from './virtual-list'
import { cn } from '@/lib/utils'

const OVERSCAN = 8
const SETTLE_MS = 500

// The long form of ./virtual-list, which loads this file only when a list needs
// it. It keeps just the rows near the view in the document.
export function PageWindow<T>(props: ListProps<T>) {
  const list = useRef<HTMLUListElement>(null)
  const scrollMargin = usePageOffset(list)
  const focus = useFocusedRow(props)
  const virtualizer = useWindowVirtualizer<HTMLLIElement>({
    ...useOptions(props, focus.index),
    scrollMargin,
  })
  return <Rows {...props} ref={list} virtualizer={virtualizer} focus={focus} />
}

export function BoxWindow<T>({
  boxClassName,
  ...props
}: ListProps<T> & { boxClassName?: string }) {
  const box = useRef<HTMLDivElement>(null)
  const focus = useFocusedRow(props)
  const virtualizer = useVirtualizer<HTMLDivElement, HTMLLIElement>({
    ...useOptions(props, focus.index),
    getScrollElement: () => box.current,
  })
  return (
    <div ref={box} className={cn('overflow-y-auto', boxClassName)}>
      <Rows {...props} virtualizer={virtualizer} focus={focus} />
    </div>
  )
}

function useOptions<T>(
  { items, getKey, rowHeight }: ListProps<T>,
  focused: number,
) {
  // The virtualizer lays the whole list out again when this changes, which a
  // new item or estimate calls for and an ordinary render does not.
  const getItemKey = useCallback(
    (index: number) => getKey(items[index]),
    [items, rowHeight],
  )
  return {
    count: items.length,
    estimateSize: () => rowHeight,
    getItemKey,
    overscan: OVERSCAN,
    // Otherwise a row measured mid-frame reports a ResizeObserver loop error.
    useAnimationFrameWithResizeObserver: true,
    // Tab moves through the rows in the document, so keep the ones it can
    // reach next: either end from outside the list, and both neighbors of the
    // focused row. That row stays too, or scrolling away would drop focus.
    rangeExtractor: (range: Range) => {
      const shown = new Set(defaultRangeExtractor(range))
      for (const index of [0, range.count - 1]) shown.add(index)
      if (focused >= 0)
        for (const index of [focused - 1, focused, focused + 1])
          if (index >= 0 && index < range.count) shown.add(index)
      return [...shown].sort((a, b) => a - b)
    },
  }
}

// Follows the row by key, so a live update above it cannot move the pin to
// another row.
function useFocusedRow<T>({ items, getKey }: ListProps<T>) {
  const [key, setKey] = useState<string | null>(null)
  const focusedAt = useRef(0)
  return {
    focusedAt,
    index: key === null ? -1 : items.findIndex((item) => getKey(item) === key),
    onFocus: ({ target }: FocusEvent<HTMLUListElement>) => {
      const row = target.closest<HTMLElement>('li[data-index]')
      if (!row) return
      focusedAt.current = performance.now()
      setKey(getKey(items[Number(row.dataset.index)]))
    },
    onBlur: ({ currentTarget, target, relatedTarget }: FocusEvent) => {
      // Switching to another window leaves the row focused for the return.
      if (
        !currentTarget.contains(relatedTarget) &&
        document.activeElement !== target
      )
        setKey(null)
    },
  }
}

// Where the list starts on the page. Anything above it can change height.
function usePageOffset(list: RefObject<HTMLElement | null>) {
  const [offset, setOffset] = useState(0)
  useLayoutEffect(() => {
    const measure = () => {
      const top = list.current?.getBoundingClientRect().top
      if (top !== undefined) setOffset(Math.round(top + window.scrollY))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(document.body)
    return () => observer.disconnect()
  }, [list])
  return offset
}

function Rows<T>({
  items,
  getKey,
  className,
  rowClassName,
  children,
  ref,
  virtualizer,
  focus,
}: ListProps<T> & {
  ref?: Ref<HTMLUListElement>
  virtualizer:
    | Virtualizer<Window, HTMLLIElement>
    | Virtualizer<HTMLDivElement, HTMLLIElement>
  focus: ReturnType<typeof useFocusedRow>
}) {
  const rows = virtualizer.getVirtualItems()
  const margin = virtualizer.options.scrollMargin
  // Focus can land among rows that were never measured, such as the last one
  // by Shift+Tab. Measuring them moves it, so bring it back into view, a frame
  // later because the virtualizer corrects the scroll itself after this
  // commit. Only just after the focus, or this would fight a reader who
  // scrolls away.
  const { focusedAt, index: focused } = focus
  const end = rows.find(({ index }) => index === focused)?.end
  useLayoutEffect(() => {
    if (end === undefined || performance.now() - focusedAt.current > SETTLE_MS)
      return
    const frame = requestAnimationFrame(() =>
      document
        .querySelector('li[data-index] :focus-visible')
        ?.scrollIntoView({ block: 'nearest' }),
    )
    return () => cancelAnimationFrame(frame)
  }, [end, focused, focusedAt])
  return (
    <ul
      ref={ref}
      // Safari drops list semantics from an unstyled list without the role.
      role="list"
      onFocus={focus.onFocus}
      onBlur={focus.onBlur}
      className={cn('relative box-content', className)}
      style={{ height: virtualizer.getTotalSize() }}
    >
      {rows.map(({ index, start }) => (
        <li
          key={getKey(items[index])}
          ref={virtualizer.measureElement}
          data-index={index}
          // A screen reader still hears the row's place in the whole list.
          aria-posinset={index + 1}
          aria-setsize={items.length}
          className={cn('absolute inset-x-0 top-0', rowClassName)}
          style={{ transform: `translateY(${start - margin}px)` }}
        >
          {children(items[index])}
        </li>
      ))}
    </ul>
  )
}
