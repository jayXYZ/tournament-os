// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { AdjudicationDialog } from './adjudication-dialog'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import { unmountDialogRoot } from '@/test/unmount-dialog-root'

const { save, preview, success } = vi.hoisted(() => ({
  save: vi.fn(),
  preview: vi.fn(),
  success: vi.fn(),
}))
vi.mock('convex/react', () => ({ useQuery: preview, useMutation: () => save }))
vi.mock('sonner', () => ({ toast: { success, error: vi.fn() } }))
const registrationId = 'first' as Id<'tournamentRegistrations'>
const matchId = 'table' as Id<'tournamentMatches'>
const details = {
  reviewToken: 'initial',
  roundNumber: 2,
  tableNumber: 7,
  requiredWins: 2,
  bracket: true,
  players: ['Pat', 'Lee'].map((name, i) => ({
    registrationId: i ? 'second' : registrationId,
    name,
    status: 'active',
    wins: 0,
    losses: 0,
    draws: 0,
  })),
  kind: null,
  reporter: null,
}
const onClose = vi.fn()
let root: ReturnType<typeof createRoot>
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  root = createRoot(document.body)
  vi.clearAllMocks()
  preview.mockReturnValue(details)
})
afterEach(async () => {
  await unmountDialogRoot(root)
  vi.unstubAllGlobals()
})
function button(label: string) {
  const btn = Array.from(document.querySelectorAll('button')).find(
    (p) => p.textContent === label,
  )
  if (!btn) throw new Error(`No button ${label}`)
  return btn
}
async function click(label: string) {
  await act(() => button(label).click())
}
async function choose(id: string) {
  await act(() => document.getElementById(id)!.click())
}
test('a live report resets selection and requires review before an override', async () => {
  const show = () =>
    act(() =>
      root.render(
        <AdjudicationDialog
          target={{ kind: 'forfeit', matchId }}
          onClose={onClose}
        />,
      ),
    )
  await show()
  expect(button('Record forfeit').disabled).toBe(true)
  await choose(registrationId)
  expect(document.body.textContent).toContain('Lee wins 2–0')
  preview.mockReturnValue({
    ...details,
    reviewToken: 'new',
    kind: 'played',
    reporter: 'Pat',
    players: [
      { ...details.players[0], wins: 2, losses: 1 },
      details.players[1],
    ],
  })
  await show()
  expect(document.body.textContent).toContain(
    'Played · Pat wins 2–1 · Reported by Pat',
  )
  await click('Review changes')
  expect(button('Record forfeit').disabled).toBe(true)
  await choose('second')
  await click('Record forfeit')
  expect(save).toHaveBeenCalledExactlyOnceWith({
    decision: { kind: 'forfeit', matchId, registrationId: 'second' },
    expectedReviewToken: 'new',
  })
})
test('both absent defaults to two drops and allows a separate keep-in', async () => {
  await act(() =>
    root.render(
      <AdjudicationDialog
        target={{ kind: 'no_show', matchId }}
        onClose={onClose}
      />,
    ),
  )
  expect(button('Record no-show').disabled).toBe(true)
  await choose(registrationId)
  await choose('second')
  await choose('drop-second')
  expect(document.body.textContent).toContain('Double loss')
  expect(document.body.textContent).toContain('Neither advances')
  await click('Record no-show')
  expect(save).toHaveBeenCalledExactlyOnceWith({
    decision: {
      kind: 'no_show',
      matchId,
      absent: [
        { registrationId, drop: true },
        { registrationId: 'second', drop: false },
      ],
    },
    expectedReviewToken: 'initial',
  })
  expect(success.mock.calls[0][1].description).toContain(
    'Pat — dropped · Lee — active',
  )
})
test('DQ requires a private reason and a separate destructive confirmation even between rounds', async () => {
  preview.mockReturnValue({
    ...details,
    players: details.players.slice(0, 1),
    roundNumber: null,
    tableNumber: null,
  })
  const combined = vi.fn()
  await act(() =>
    root.render(
      <AdjudicationDialog
        target={{ kind: 'dq', registrationId }}
        onClose={onClose}
        save={combined}
      />,
    ),
  )
  expect(document.body.textContent).toContain('No round in progress')
  const reason = document.querySelector('textarea')!
  const dialog = reason.closest('[role=dialog]')!
  expect(dialog.hasAttribute('data-sentry-block')).toBe(true)
  expect(dialog.classList.contains('print:hidden')).toBe(true)
  for (const text of ['  ', 'Private detail']) {
    await act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value',
      )?.set?.call(reason, text)
      reason.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(button('Review disqualification').disabled).toBe(!text.trim())
  }
  await click('Review disqualification')
  const confirmation = document.querySelector('[role=alertdialog]')!
  expect(confirmation.textContent).toContain('Disqualify Pat?')
  expect(confirmation.textContent).toContain('No match result changes')
  await act(() => confirmation.querySelector('button')!.click())
  expect(combined).not.toHaveBeenCalled()
  await click('Review disqualification')
  await click('Disqualify player')
  expect(combined).toHaveBeenCalledExactlyOnceWith({
    decision: { kind: 'dq', registrationId, reason: 'Private detail' },
    expectedReviewToken: 'initial',
  })
  expect(save).not.toHaveBeenCalled()
  expect(JSON.stringify(success.mock.calls)).not.toContain('Private detail')
})

test('a double loss in the final previews no winner', async () => {
  preview.mockReturnValue({ ...details, bracketFinal: true })
  await act(() =>
    root.render(
      <AdjudicationDialog
        target={{ kind: 'no_show', matchId }}
        onClose={onClose}
      />,
    ),
  )
  await choose(registrationId)
  await choose('second')
  expect(document.body.textContent).toContain(
    'The final ends without a winner.',
  )
  await click('Cancel')
  expect(save).not.toHaveBeenCalled()
})

test('a linked match loss only targets the selected registration', async () => {
  const combined = vi.fn()
  await act(() =>
    root.render(
      <AdjudicationDialog
        target={{ kind: 'forfeit', matchId, playerId: registrationId }}
        save={combined}
        onClose={onClose}
      />,
    ),
  )
  await choose('second')
  await click('Record forfeit')
  expect(combined).toHaveBeenCalledExactlyOnceWith({
    decision: { kind: 'forfeit', matchId, registrationId },
    expectedReviewToken: 'initial',
  })
  expect(save).not.toHaveBeenCalled()
})

test('a held award names the winner and keeps any existing DQ visible', async () => {
  preview.mockReturnValue({
    ...details,
    held: true,
    kind: 'dq',
    players: [
      { ...details.players[0], status: 'disqualified', losses: 2 },
      { ...details.players[1], wins: 2 },
    ],
  })
  await act(() =>
    root.render(
      <AdjudicationDialog
        target={{ kind: 'forfeit', matchId }}
        onClose={onClose}
      />,
    ),
  )
  expect(document.body.textContent).toContain('DQ · Lee wins 2–0')
  expect(document.body.textContent).toContain(
    'Players cannot see these pairings yet.',
  )
  await choose('second')
  expect(document.body.textContent).toContain(
    'Neither advances. The disqualification stands.',
  )
})
