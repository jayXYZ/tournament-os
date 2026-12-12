import type { PaginationStatus } from 'convex/react'

export type EventPaging = {
  status: PaginationStatus
  loadMore: () => void
}

// A grouped table can have one stream per kind and lifecycle. Advance
// each unfinished cursor once per click, never a skipped subscription.
export function eventPaging(pages: Array<EventPaging>): EventPaging {
  const more = pages.filter((page) => page.status === 'CanLoadMore')
  return {
    status: pages.some((page) => page.status === 'LoadingFirstPage')
      ? 'LoadingFirstPage'
      : pages.some((page) => page.status === 'LoadingMore')
        ? 'LoadingMore'
        : more.length
          ? 'CanLoadMore'
          : 'Exhausted',
    loadMore: () => more.forEach((page) => page.loadMore()),
  }
}
