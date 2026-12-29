// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { getFunctionName } from 'convex/server'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { BadgeApprovalCard } from './badge-approval-card'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'

const update = vi.hoisted(() => vi.fn())
vi.mock('convex/react', () => ({
  useMutation:
    (ref: Parameters<typeof getFunctionName>[0]) => (args: unknown) =>
      update(getFunctionName(ref), args),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  update.mockReset().mockResolvedValue(null)
})
afterEach(async () => {
  await act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

async function render(convention: Partial<Doc<'conventions'>>) {
  await act(() =>
    root.render(
      <BadgeApprovalCard
        convention={{ _id: 'con', ...convention } as Doc<'conventions'>}
      />,
    ),
  )
  return host.querySelector<HTMLButtonElement>('[role=switch]')!
}

test.each([
  [undefined, true],
  [true, false],
])('switches approval from %s to %s', async (current, next) => {
  const toggle = await render({
    lifecycle: 'registration',
    registrationRequiresApproval: current,
  })
  expect(toggle.getAttribute('aria-checked')).toBe(String(!next))
  await act(() => toggle.click())
  expect(update).toHaveBeenCalledWith(
    'conventions/lifecycle:updateConventionSetup',
    { conventionId: 'con', registrationRequiresApproval: next },
  )
})

test.each(['completed', 'cancelled'] as const)(
  'a %s convention locks the switch',
  async (lifecycle) => {
    const toggle = await render({ lifecycle })
    expect(toggle.disabled).toBe(true)
    await act(() => toggle.click())
    expect(update).not.toHaveBeenCalled()
  },
)
