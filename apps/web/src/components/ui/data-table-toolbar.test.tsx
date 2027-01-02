// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Root } from 'react-dom/client'
import type * as CalendarModule from '@/components/ui/calendar'
import type { DataTableFilterDef } from './data-table-toolbar'
import { unmountDialogRoot } from '@/test/unmount-dialog-root'

let root: Root
const onChange = vi.fn()
const dates: DataTableFilterDef = {
  id: 'dates',
  label: 'Dates',
  kind: 'dateRange',
  value: {
    from: new Date(2099, 2, 6).getTime(),
    to: new Date(2099, 2, 6, 23, 59, 59, 999).getTime(),
  },
  onChange,
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  onChange.mockReset()
  root = createRoot(document.body.appendChild(document.createElement('div')))
})

afterEach(async () => {
  await unmountDialogRoot(root)
  document.body.replaceChildren()
  vi.doUnmock('@/components/ui/calendar')
  vi.resetModules()
  vi.unstubAllGlobals()
})

const popover = () =>
  document.querySelector<HTMLElement>('[data-slot=popover-content]')

const clear = () =>
  [...popover()!.querySelectorAll('button')].find(
    (button) => button.textContent === 'Clear',
  )!

// A fresh module each time, so the calendar has not been downloaded yet.
async function open() {
  const { DataTableToolbar } = await import('./data-table-toolbar')
  act(() => root.render(<DataTableToolbar filters={[dates]} />))
  act(() =>
    document
      .querySelector<HTMLButtonElement>('button[aria-label^="Dates:"]')!
      .click(),
  )
}

test('opening a date filter downloads the calendar and moves focus to the chosen day', async () => {
  await open()
  expect(popover()).not.toBeNull()
  expect(popover()!.querySelector('[data-slot=calendar]')).toBeNull()
  expect(popover()!.contains(document.activeElement)).toBe(true)
  expect(document.activeElement).not.toBe(clear())
  await act(async () => {
    await import('@/components/ui/calendar')
  })
  expect(popover()!.querySelector('[data-slot=calendar]')).not.toBeNull()
  expect(document.activeElement?.getAttribute('data-day')).toBe(
    new Date(2099, 2, 6).toLocaleDateString(),
  )
  // The first import of the calendar can be slow on a busy machine.
}, 20_000)

test('a calendar that arrives late leaves focus on Clear', async () => {
  await open()
  act(() => clear().focus())
  await act(async () => {
    await import('@/components/ui/calendar')
  })
  expect(popover()!.querySelector('[data-slot=calendar]')).not.toBeNull()
  expect(document.activeElement).toBe(clear())
}, 20_000)

// React may hold a rendered calendar back for a moment before showing it.
test('focus that reaches Clear before the calendar appears stays there', async () => {
  const { Calendar } = await vi.importActual<typeof CalendarModule>(
    '@/components/ui/calendar',
  )
  vi.doMock('@/components/ui/calendar', () => ({
    Calendar: (props: React.ComponentProps<typeof Calendar>) => {
      clear().focus()
      return <Calendar {...props} />
    },
  }))
  await open()
  await act(async () => {
    await import('@/components/ui/calendar')
  })
  expect(popover()!.querySelector('[data-slot=calendar]')).not.toBeNull()
  expect(document.activeElement).toBe(clear())
}, 20_000)

test('a failed calendar download says so and the filter can still be cleared', async () => {
  vi.doMock('@/components/ui/calendar', () => {
    throw new Error('Failed to fetch dynamically imported module')
  })
  await open()
  await act(async () => {
    await import('@/components/ui/calendar').catch(() => {})
  })
  expect(popover()!.querySelector('[role=alert]')?.textContent).toContain(
    'Reload the page',
  )
  act(() => clear().click())
  expect(onChange).toHaveBeenCalledWith(undefined)
})
