// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { KeepRunningCard } from './keep-running-card'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { Root } from 'react-dom/client'

const state = vi.hoisted(() => ({
  series: { name: 'Pod', publicCode: 'PDS234', repeats: false },
  setRepeats: vi.fn(() => Promise.resolve()),
}))
vi.mock('convex/react', () => ({
  useQuery: () => state.series,
  useMutation: () => state.setRepeats,
}))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}))

let root: Root
let container: HTMLDivElement
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

function render(repeats: boolean, onDemand = true) {
  state.series = { ...state.series, repeats }
  act(() =>
    root.render(
      <KeepRunningCard
        tournament={
          {
            _id: 'session',
            seriesId: 'series',
            lifecycle: 'in_progress',
            onDemand: onDemand ? { opensAt: 0, closesAt: 1 } : undefined,
          } as Doc<'tournaments'>
        }
      />,
    ),
  )
  return container.querySelector<HTMLButtonElement>('#keep-running')
}

test('a session under way can still turn its series on or off', async () => {
  const control = render(false)!
  expect(control.disabled).toBe(false)
  await act(async () => {
    control.click()
    await Promise.resolve()
  })
  expect(state.setRepeats).toHaveBeenCalledWith({
    tournamentId: 'session',
    repeats: true,
  })
})

test('a session with a set start offers it only to stop the others', () => {
  expect(render(false, false)).toBeNull()
  expect(render(true, false)).not.toBeNull()
})
