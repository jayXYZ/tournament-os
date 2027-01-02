// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { MoreTab } from './more-tab'
import type * as Core from '@paper-pairings/core'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import { unmountDialogRoot } from '@/test/unmount-dialog-root'

const drop = vi.hoisted(() => vi.fn())
vi.mock('@paper-pairings/core', async (importOriginal) => ({
  ...(await importOriginal<typeof Core>()),
  useMyMatchHistory: () => [],
}))
vi.mock('@paper-pairings/core/player-writes', () => ({
  useDropSelf: () => drop,
}))
vi.mock('@/components/settings/notifications', () => ({
  EventNotifications: () => null,
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

test('a replacement held pairing closes the web confirmation and requires a fresh review', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  const tournamentId = 'event' as Id<'tournaments'>
  function render(dropToken: string) {
    return act(() =>
      root.render(
        <MoreTab
          tournamentId={tournamentId}
          publicCode="ABC123"
          collectsDecklists={false}
          myDecklist={null}
          currentMatch={{
            kind: 'pairings_pending',
            tournament: { name: 'Test event', lifecycle: 'in_progress' },
            myRegistrationStatus: 'active',
            myRegistrationId: 'seat' as Id<'tournamentRegistrations'>,
            round: {
              roundNumber: 1,
              roundName: 'Round 1',
              roundStatus: 'upcoming',
              isFinalRound: false,
            },
            dropWouldConcede: true,
            dropToken,
          }}
        />,
      ),
    )
  }
  function button(label: string) {
    const found = Array.from(document.querySelectorAll('button')).find(
      (el) => el.textContent.trim() === label,
    )
    if (!found) throw new Error('Missing button ' + label)
    return found
  }
  try {
    await render('first')
    await act(() => button('Drop from tournament').click())
    expect(document.body.textContent).toContain('dropping now concedes it')
    await render('replacement')
    expect(document.querySelector('[role="alertdialog"]')).toBeNull()
    expect(document.body.textContent).toContain('Your event changed.')
    expect(drop).not.toHaveBeenCalled()
    await act(() => button('Drop from tournament').click())
    expect(document.body.textContent).not.toContain('Your event changed.')
    await act(() => button('Drop').click())
    expect(drop).toHaveBeenCalledExactlyOnceWith({
      tournamentId,
      expectedDropToken: 'replacement',
    })
    expect(button('Drop from tournament').disabled).toBe(true)
  } finally {
    await unmountDialogRoot(root)
    container.remove()
    vi.unstubAllGlobals()
  }
})
