// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { ConvexError } from 'convex/values'
import { toast } from 'sonner'
import { FixedTableNotices, useFixedTableNotices } from './fixed-table-notices'
import { UnpairedPlayersPanel } from './pairings/unpaired-players-panel'
import { RegistrationsView } from './registrations-view'
import { FixedTableDialog } from './fixed-table-dialog'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { ManagedTournament } from '@/components/organizer-workspace/managed-event'
import { unmountDialogRoot } from '@/test/unmount-dialog-root'

const save = vi.hoisted(() => vi.fn())
const query = vi.hoisted(() => vi.fn())
const roster = vi.hoisted(() => vi.fn())
vi.mock('convex/react', () => ({
  useMutation: () => save,
  useConvex: () => ({}),
  useQuery: query,
  usePaginatedQuery: roster,
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

test('staff can retry a conflict, replace paper, or clear the reviewed request', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  const close = vi.fn()
  const render = (fixedTable?: number, clearOnly = false) =>
    act(() =>
      root.render(
        <FixedTableNotices>
          <FixedTableDialog
            clearOnly={clearOnly}
            name="Bo"
            close={close}
            restoreFocus={vi.fn()}
            registration={
              {
                _id: 'abcd1234seat',
                fixedTable,
              } as Doc<'tournamentRegistrations'>
            }
          />
        </FixedTableNotices>,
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
    expect(container.textContent).toContain('changed for #abcd1234')
    await act(() => root.render(null))
    await render(37, true)
    expect(document.querySelector('[role=dialog] input')).toBeNull()
    expect(document.body.textContent).not.toContain('Save fixed table')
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
    await unmountDialogRoot(root)
    container.remove()
    vi.unstubAllGlobals()
  }
})

test('the roster shows the request and opens the tagged editor from Manage', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  roster.mockReturnValue({
    status: 'Exhausted',
    results: [
      {
        registration: {
          _id: 'abcd1234seat',
          entryStatus: 'confirmed',
          participationStatus: 'active',
          fixedTable: 37,
        },
        playerName: 'Bo',
        canSetFixedTable: true,
        nameEffect: null,
        dropEffect: null,
        disqualifyEffect: null,
        approveEffect: null,
        rejectEffect: null,
        waitlistEffect: null,
      },
    ],
  })
  try {
    await act(() =>
      root.render(
        <RegistrationsView
          tournament={
            {
              publicCode: 'ABC123',
              _id: 'event',
              format: 'standard',
              lifecycle: 'in_progress',
            } as ManagedTournament
          }
          filter={undefined}
          setFilter={vi.fn()}
        />,
      ),
    )
    expect(container.textContent).toContain('Fixed table 37')
    const trigger = container.querySelector('button[aria-label="Manage Bo"]')!
    await act(() => {
      trigger.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      )
    })
    const edit = Array.from(
      document.querySelectorAll<HTMLElement>('[role=menuitem]'),
    ).find((item) => item.textContent.includes('Edit fixed table'))!
    await act(() => edit.click())
    expect(document.querySelector('[role=dialog]')?.textContent).toContain(
      'Bo #abcd1234',
    )
    expect(
      document.querySelector<HTMLInputElement>('[role=dialog] input')?.value,
    ).toBe('37')
  } finally {
    await unmountDialogRoot(root)
    container.remove()
    vi.unstubAllGlobals()
  }
})

test('manual pairing conflicts stay inside the staff event across tabs', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  function Reminder() {
    const notices = useFixedTableNotices()
    return <button onClick={() => notices?.remind('#prior123')}>Remind</button>
  }
  const message = '#abcd1234 and #efgh5678 need the same table.'
  save.mockRejectedValueOnce(new ConvexError(message))
  query.mockReturnValue([
    { registrationId: 'bo', playerName: 'Bo' },
    { registrationId: 'ali', playerName: 'Ali' },
  ])
  try {
    await act(() =>
      root.render(
        <FixedTableNotices key="event">
          <UnpairedPlayersPanel
            roundId={'round' as Doc<'tournamentRounds'>['_id']}
          />
        </FixedTableNotices>,
      ),
    )
    await act(() => host.querySelector('button')!.click())
    const dialog = document.querySelector('[role=dialog]')!
    const submit = Array.from(dialog.querySelectorAll('button')).find(
      (item) => item.textContent === 'Pair players',
    )!
    await act(() => submit.click())
    expect(dialog.querySelector('[role=alert]')?.textContent).toBe(message)
    expect(toast.error).not.toHaveBeenCalled()
    await act(() =>
      root.render(
        <FixedTableNotices key="event">
          Registrations
          <Reminder />
        </FixedTableNotices>,
      ),
    )
    expect(host.querySelector('[role=alert]')?.textContent).toBe(
      `Last pairing attempt failed. ${message}`,
    )
    const click = (text: string) =>
      act(() =>
        Array.from(host.querySelectorAll('button'))
          .find((b) => b.textContent === text)!
          .click(),
      )
    await click('Remind')
    await click('Dismiss error')
    expect(host.textContent).not.toContain(message)
    expect(host.textContent).toContain('#prior123')
    await act(() =>
      root.render(
        <FixedTableNotices key="other">Other event</FixedTableNotices>,
      ),
    )
    expect(host.textContent).not.toContain('#prior123')
  } finally {
    await unmountDialogRoot(root)
    query.mockReset()
    host.remove()
    vi.unstubAllGlobals()
  }
})
