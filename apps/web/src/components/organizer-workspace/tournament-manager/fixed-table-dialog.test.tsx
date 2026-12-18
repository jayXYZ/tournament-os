// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { ConvexError } from 'convex/values'
import { toast } from 'sonner'
import { FixedTableDialog } from './fixed-table-dialog'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'

const save = vi.hoisted(() => vi.fn())
vi.mock('convex/react', () => ({ useMutation: () => save }))
vi.mock('sonner', () => ({ toast: { success: vi.fn() } }))

test('staff can retry a conflict, replace paper, or clear the reviewed request', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  const close = vi.fn()
  const render = (fixedTable?: number) =>
    act(() =>
      root.render(
        <FixedTableDialog
          name="Bo"
          close={close}
          restoreFocus={vi.fn()}
          registration={
            {
              _id: 'abcd1234seat',
              fixedTable,
            } as Doc<'tournamentRegistrations'>
          }
        />,
      ),
    )
  const button = (label: string) =>
    Array.from(document.querySelectorAll('button')).find(
      (b) => b.textContent === label,
    )!
  try {
    await render(1)
    expect(document.body.textContent).toContain('Bo #abcd1234')
    const input = document.querySelector('input')!
    await act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(input, '37')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    save.mockRejectedValueOnce(new ConvexError('Choose another table.'))
    await act(() => button('Save fixed table').click())
    expect(document.querySelector('[role=alert]')?.textContent).toContain(
      'Choose another table.',
    )
    expect(close).not.toHaveBeenCalled()
    save.mockResolvedValueOnce(true)
    await act(() => button('Save fixed table').click())
    expect(save).toHaveBeenLastCalledWith({
      registrationId: 'abcd1234seat',
      expectedTable: 1,
      table: 37,
    })
    expect(toast.success).toHaveBeenCalledWith(
      expect.stringContaining('Replace printed sheets'),
    )
    expect(close).toHaveBeenCalledOnce()
    await act(() => root.render(null))
    await render(37)
    await act(() => button('Clear request').click())
    expect(save).toHaveBeenLastCalledWith({
      registrationId: 'abcd1234seat',
      expectedTable: 37,
      table: null,
    })
    await render()
    expect(document.querySelector('[role=alert]')).toBeNull()
    await act(() => root.render(null))
    await render(37)
    await render(2)
    expect(document.querySelector('[role=alert]')?.textContent).toContain(
      'request changed',
    )
    expect(button('Clear request').disabled).toBe(true)
    expect(button('Save fixed table').disabled).toBe(true)
  } finally {
    await act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  }
})
