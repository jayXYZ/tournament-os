// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Root } from 'react-dom/client'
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
  await act(async () => {
    await import('@/components/ui/calendar')
  })
  expect(popover()!.querySelector('[data-slot=calendar]')).not.toBeNull()
  expect(document.activeElement?.getAttribute('data-day')).toBe(
    new Date(2099, 2, 6).toLocaleDateString(),
  )
  // The first import of the calendar can be slow on a busy machine.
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
  const clear = [...popover()!.querySelectorAll('button')].find(
    (button) => button.textContent === 'Clear',
  )!
  act(() => clear.click())
  expect(onChange).toHaveBeenCalledWith(undefined)
})
