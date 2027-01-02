import { Suspense, lazy } from 'react'
import type { ComponentType, ReactNode } from 'react'
import { cn } from '@/lib/utils'

// Most events fit under this, and their lists render whole: browser Find
// works, and nothing has to be measured or downloaded.
const WINDOW_FROM = 100

export type ListProps<T> = {
  items: ReadonlyArray<T>
  // Reads the item alone. A new function each render is fine.
  getKey: (item: T) => string
  // The usual row height in CSS pixels. Rows are measured once they render,
  // but the scrollbar is only as steady as this is close.
  rowHeight: number
  className?: string
  rowClassName?: string
  children: (item: T) => ReactNode
}
type BoxProps<T> = ListProps<T> & { boxClassName?: string }

// The virtualizer is about 50 kB, so only a long list loads it. If it can't
// load, show every row: slow is better than missing.
const PageWindow = lazy<ComponentType<ListProps<any>>>(() =>
  import('./windowed-list').then(
    (module) => ({ default: module.PageWindow }),
    () => ({ default: WholeList }),
  ),
)
const BoxWindow = lazy<ComponentType<BoxProps<any>>>(() =>
  import('./windowed-list').then(
    (module) => ({ default: module.BoxWindow }),
    () => ({ default: WholeBox }),
  ),
)

// A list that scrolls with the page and, when it is long, keeps only the rows
// near the view in the document. Use it where the list has its own search,
// since browser Find cannot reach a row that is not there.
export function PageVirtualList<T>(props: ListProps<T>) {
  if (props.items.length <= WINDOW_FROM) return <WholeList {...props} />
  return (
    <Suspense fallback={<WholeList {...props} items={firstRows(props)} />}>
      <PageWindow {...props} />
    </Suspense>
  )
}

// The same inside its own scrolling box.
export function BoxVirtualList<T>(props: BoxProps<T>) {
  if (props.items.length <= WINDOW_FROM) return <WholeBox {...props} />
  return (
    <Suspense fallback={<WholeBox {...props} items={firstRows(props)} />}>
      <BoxWindow {...props} />
    </Suspense>
  )
}

const firstRows = <T,>({ items }: ListProps<T>) => items.slice(0, WINDOW_FROM)

function WholeBox<T>({ boxClassName, ...props }: BoxProps<T>) {
  return (
    <div className={cn('overflow-y-auto', boxClassName)}>
      <WholeList {...props} />
    </div>
  )
}

function WholeList<T>({
  items,
  getKey,
  className,
  rowClassName,
  children,
}: ListProps<T>) {
  return (
    // Safari drops list semantics from an unstyled list without the role.
    <ul role="list" className={className}>
      {items.map((item) => (
        <li key={getKey(item)} className={rowClassName}>
          {children(item)}
        </li>
      ))}
    </ul>
  )
}
