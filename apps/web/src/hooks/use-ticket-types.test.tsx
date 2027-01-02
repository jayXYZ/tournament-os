// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { useManagedTicketTypes, usePublicTicketTypes } from './use-ticket-types'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'

const query = vi.hoisted(() => vi.fn())
vi.mock('convex/react', () => ({
  useQuery: (_: unknown, args: unknown) => query(args),
}))

const noon = Date.parse('2027-03-06T12:00:00Z')
const MINUTE = 60_000
const conventionId = 'con' as Id<'conventions'>
// One sale opens a minute from now and the other closes then.
const windows = [
  { salesOpen: true, saleStartDate: noon + MINUTE, end: noon + 9 * MINUTE },
  { salesOpen: true, saleStartDate: null, end: noon },
]
const publicTypes = windows.map(({ end, ...type }) => ({
  ...type,
  saleEndDate: end,
}))
// The organizer's rows leave an unset end to `effectiveSaleEndDate`.
const managedTypes = windows.map(({ end, saleStartDate, salesOpen }) => ({
  salesOpen,
  saleStartDate: saleStartDate ?? undefined,
  effectiveSaleEndDate: end,
}))

let root: ReturnType<typeof createRoot>
let latest: Array<{ onSale: boolean }> | undefined
function Public() {
  latest = usePublicTicketTypes({ conventionId, inviteCode: 'CODE' })
  return null
}
function Managed({ id }: { id: Id<'conventions'> | null }) {
  latest = useManagedTicketTypes(id)
  return null
}
const onSale = () => latest?.map((type) => type.onSale)

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  vi.setSystemTime(noon + 30_000)
  vi.clearAllMocks()
  root = createRoot(document.createElement('div'))
})
afterEach(() => {
  act(() => root.unmount())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test.each([
  ['public', <Public key="p" />, publicTypes],
  ['managed', <Managed key="m" id={conventionId} />, managedTypes],
])(
  '%s sales open and close on the clock without another read',
  (_, view, rows) => {
    query.mockReturnValue(rows)
    act(() => root.render(view))
    expect(onSale()).toEqual([false, true])
    act(() => void vi.advanceTimersByTime(MINUTE))
    expect(onSale()).toEqual([true, false])
    // A changed argument is what makes Convex read again.
    const reads = new Set(
      query.mock.calls.map(([args]) => JSON.stringify(args)),
    )
    expect(reads.size).toBe(1)
    expect([...reads][0]).not.toContain('now')
  },
)

test('no convention skips the read and the clock', () => {
  query.mockReturnValue(undefined)
  act(() => root.render(<Managed id={null} />))
  expect(query).toHaveBeenCalledWith('skip')
  expect(latest).toBeUndefined()
  const renders = query.mock.calls.length
  act(() => void vi.advanceTimersByTime(3 * MINUTE))
  expect(query).toHaveBeenCalledTimes(renders)
})
