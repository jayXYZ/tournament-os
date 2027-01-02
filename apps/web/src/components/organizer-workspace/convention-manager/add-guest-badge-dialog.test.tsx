// @vitest-environment jsdom
import { act } from 'react'
import { getFunctionName } from 'convex/server'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { AddGuestBadgeDialog } from './add-guest-badge-dialog'
import { BadgeRosterView } from './badge-roster-view'
import type { FunctionReference } from 'convex/server'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { ManagedConvention } from '@/components/organizer-workspace/managed-event'
import { unmountDialogRoot } from '@/test/unmount-dialog-root'

const { mutate, error, tickets, roster, managed } = vi.hoisted(() => ({
  managed: vi.fn(),
  mutate: vi.fn(),
  error: vi.fn(),
  tickets: vi.fn(),
  roster: vi.fn(),
}))
vi.mock('convex/react', () => ({
  useMutation: (mutation: FunctionReference<'mutation'>) => (args: unknown) =>
    mutate(getFunctionName(mutation), args),
  useQuery: (query: FunctionReference<'query'>, args: unknown) =>
    args === 'skip'
      ? undefined
      : getFunctionName(query) ===
          'conventions/ticketTypes:listTicketTypesForOrganizer'
        ? tickets()
        : managed() && { convention: managed() },
  usePaginatedQuery: () => ({
    results: roster(),
    status: 'Exhausted',
    loadMore: vi.fn(),
  }),
}))
vi.mock('./convention-manager-context', () => ({
  useManagedConvention: () => ({ conventionId: 'con', publicCode: 'ABC123' }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error } }))

const convention = {
  _id: 'con',
  lifecycle: 'registration',
  confirmedRegistrationCount: 3,
  playerCapacity: 8,
  timeZone: 'America/New_York',
} as ManagedConvention
const free = {
  _id: 'free',
  name: 'Day pass',
  priceCents: 0,
  salesOpen: true,
  effectiveSaleEndDate: Infinity,
  confirmedCount: 0,
}
const paid = { ...free, _id: 'paid', name: 'Weekend', priceCents: 2000 }

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>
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
  vi.clearAllMocks()
  mutate.mockResolvedValue('badge')
  tickets.mockReturnValue([free, paid])
  roster.mockReturnValue([])
  managed.mockReturnValue(convention)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await unmountDialogRoot(root)
  container.remove()
  vi.unstubAllGlobals()
})

const button = (label: string, scope: ParentNode = container) =>
  Array.from(scope.querySelectorAll('button')).find(
    (candidate) => candidate.textContent.trim() === label,
  )!
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!
const radio = (id: string) =>
  dialog().querySelector<HTMLButtonElement>(`#guest-ticket-${id}`)!

async function open(event = convention) {
  await act(() => root.render(<AddGuestBadgeDialog convention={event} />))
  await act(() => button('Add guest').click())
}
async function typeName(value: string) {
  const input = dialog().querySelector<HTMLInputElement>(
    '#add-guest-badge-name',
  )!
  await act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const submit = () =>
  dialog()
    .querySelector('form')!
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))

test('a paid ticket states the organizer-settled fee and submits the price shown once', async () => {
  let finish!: () => void
  mutate.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve
    }),
  )
  await open()
  await typeName('Jordan Lee')
  // No ticket is assumed when there is a choice.
  await act(() => submit())
  expect(mutate).not.toHaveBeenCalled()
  expect(button('Add guest', dialog()).disabled).toBe(true)
  expect(dialog().textContent).not.toContain('yours to settle')

  await act(() => radio('paid').click())
  expect(button('Add guest', dialog()).disabled).toBe(false)
  expect(dialog().textContent).toContain('$20.00 is yours to settle')
  expect(dialog().textContent).toContain("won't charge them")
  // The first goes through the real button, so native validation applies;
  // the second lands before React can render the busy state.
  await act(() => {
    button('Add guest', dialog()).click()
    submit()
  })
  await act(() => submit())
  expect(mutate.mock.calls).toEqual([
    [
      'conventions/registrations:addGuestBadge',
      {
        conventionId: 'con',
        ticketTypeId: 'paid',
        displayName: 'Jordan Lee',
        expectedFeeCents: 2000,
      },
    ],
  ])
  await act(async () => {
    finish()
    await Promise.resolve()
  })
  expect(document.querySelector('[role="dialog"]')).toBeNull()
})

test('unavailable tickets cannot be chosen, and the only available one is', async () => {
  tickets.mockReturnValue([
    { ...paid, _id: 'early', salesOpen: false },
    { ...paid, _id: 'full', capacity: 2, confirmedCount: 2 },
    free,
  ])
  await open()
  expect(radio('early').disabled).toBe(true)
  expect(radio('full').disabled).toBe(true)
  expect(dialog().textContent).toContain('Not on sale')
  expect(dialog().textContent).toContain('Sold out')
  expect(radio('free').getAttribute('aria-checked')).toBe('true')
  expect(dialog().textContent).not.toContain('yours to settle')
})

test('a price change while the form is open needs the ticket chosen again', async () => {
  await open()
  await typeName('Jordan Lee')
  await act(() => radio('paid').click())
  tickets.mockReturnValue([free, { ...paid, priceCents: 3000 }])
  await act(() => root.render(<AddGuestBadgeDialog convention={convention} />))
  expect(dialog().textContent).toContain('Choose a ticket again')
  expect(button('Add guest', dialog()).disabled).toBe(true)
  await act(() => submit())
  expect(mutate).not.toHaveBeenCalled()

  await act(() => radio('paid').click())
  expect(dialog().textContent).toContain('$30.00 is yours to settle')
  await act(async () => {
    button('Add guest', dialog()).click()
    await Promise.resolve()
  })
  expect(mutate).toHaveBeenCalledWith(
    'conventions/registrations:addGuestBadge',
    expect.objectContaining({ ticketTypeId: 'paid', expectedFeeCents: 3000 }),
  )
})

test('a sole ticket that goes off sale is never swapped for another', async () => {
  tickets.mockReturnValue([free, { ...paid, salesOpen: false }])
  await open()
  await typeName('Jordan Lee')
  expect(radio('free').getAttribute('aria-checked')).toBe('true')
  tickets.mockReturnValue([{ ...free, salesOpen: false }, paid])
  await act(() => root.render(<AddGuestBadgeDialog convention={convention} />))
  expect(radio('paid').getAttribute('aria-checked')).toBe('false')
  expect(dialog().textContent).toContain('Choose a ticket again')
  await act(() => submit())
  expect(mutate).not.toHaveBeenCalled()
})

test('a convention that fills while the form is open takes no more guests', async () => {
  tickets.mockReturnValue([free])
  await open()
  await typeName('Jordan Lee')
  expect(button('Add guest', dialog()).disabled).toBe(false)
  await act(() =>
    root.render(
      <AddGuestBadgeDialog
        convention={{ ...convention, confirmedRegistrationCount: 8 }}
      />,
    ),
  )
  expect(dialog().textContent).toContain('This convention is sold out.')
  expect(button('Add guest', dialog()).disabled).toBe(true)
  await act(() => submit())
  expect(mutate).not.toHaveBeenCalled()
})

test('a guest who takes the last place is added without a sold-out message', async () => {
  let finish!: () => void
  mutate.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve
    }),
  )
  // Radix keeps a closing dialog mounted while its exit animation runs.
  const computed = window.getComputedStyle.bind(window)
  vi.stubGlobal('getComputedStyle', (element: Element) => {
    const style = computed(element)
    Object.defineProperty(style, 'animationName', {
      value: `${element.getAttribute('data-state')}`,
    })
    return style
  })
  const render = (event: ManagedConvention) =>
    act(() => root.render(<AddGuestBadgeDialog convention={event} />))
  const quiet = () =>
    expect(dialog().textContent).not.toMatch(
      /sold out\.|Choose a ticket again|No ticket is on sale/,
    )
  tickets.mockReturnValue([{ ...free, capacity: 1 }])
  await open()
  await typeName('Jordan Lee')
  await act(() => submit())

  // The ticket and then the convention fill before the mutation answers.
  tickets.mockReturnValue([{ ...free, capacity: 1, confirmedCount: 1 }])
  await render(convention)
  quiet()
  await render({ ...convention, confirmedRegistrationCount: 8 })
  quiet()
  await act(async () => {
    finish()
    await Promise.resolve()
  })
  expect(dialog().getAttribute('data-state')).toBe('closed')
  quiet()
})

test('tickets of the same name and price are told apart', async () => {
  const day = (_id: string, date: number) => ({
    ...free,
    _id,
    admissionStartDate: Date.UTC(2027, 4, date, 13),
    admissionEndDate: Date.UTC(2027, 4, date, 22),
  })
  tickets.mockReturnValue([
    day('sat', 1),
    day('sun', 2),
    { ...day('hall', 2), description: 'Hall B' },
  ])
  await open()
  const label = (id: string) =>
    dialog().querySelector(`label[for="guest-ticket-${id}"]`)!.textContent
  expect(label('sat')).toContain('May 1')
  expect(label('sun')).toContain('May 2')
  expect(label('hall')).toContain('Hall B')
})

test('a refusal keeps the form for another try', async () => {
  tickets.mockReturnValue([free])
  mutate.mockRejectedValueOnce(new Error('sold out'))
  await open()
  await typeName('Jordan Lee')
  const send = () =>
    act(async () => {
      submit()
      await Promise.resolve()
    })
  await send()
  expect(error).toHaveBeenCalledOnce()
  expect(dialog()).not.toBeNull()
  await send()
  expect(mutate).toHaveBeenCalledTimes(2)
})

test.each([
  { lifecycle: 'setup' as const },
  { lifecycle: 'completed' as const },
  { confirmedRegistrationCount: 8 },
])('no guest is offered for %o', async (change) => {
  await act(() =>
    root.render(
      <AddGuestBadgeDialog convention={{ ...convention, ...change }} />,
    ),
  )
  expect(button('Add guest').disabled).toBe(true)
})

test("the roster names a guest's fee and removal promises no refund", async () => {
  roster.mockReturnValue([
    {
      registration: {
        _id: 'badge',
        entryStatus: 'confirmed',
        organizerSettledFeeCents: 2000,
      },
      playerName: 'Jordan Lee',
      isGuest: true,
      ticketTypeName: 'Weekend',
      paymentStatus: null,
    },
    {
      registration: { _id: 'own', entryStatus: 'cancelled' },
      playerName: 'Jordan Lee',
      isGuest: false,
      ticketTypeName: 'Weekend',
      paymentStatus: null,
    },
  ])
  await act(() =>
    root.render(<BadgeRosterView conventionId={'con' as Id<'conventions'>} />),
  )
  expect(container.textContent).toContain('$20.00 outside the app')
  // The one mark that tells two people of the same name apart.
  expect(
    Array.from(container.querySelectorAll('tbody tr td:first-child')).map(
      (cell) => cell.textContent,
    ),
  ).toEqual(['Jordan LeeGuest', 'Jordan Lee'])
  await act(() => button('Remove').click())
  const confirm = document.querySelector('[role="alertdialog"]')!
  expect(confirm.textContent).toContain('Remove guest Jordan Lee?')
  expect(confirm.textContent).toContain('The app holds no payment')
  expect(confirm.textContent).not.toContain('refunded in full')
  await act(async () => {
    button('Remove badge', confirm).click()
    await Promise.resolve()
  })
  expect(mutate).toHaveBeenCalledWith('conventions/registrations:removeBadge', {
    registrationId: 'badge',
  })
})

test('a free guest is removed without any mention of a refund', async () => {
  roster.mockReturnValue([
    {
      registration: { _id: 'badge', entryStatus: 'confirmed' },
      playerName: 'Jordan Lee',
      isGuest: true,
      ticketTypeName: 'Day pass',
      paymentStatus: null,
    },
  ])
  const view = <BadgeRosterView conventionId={'con' as Id<'conventions'>} />
  await act(() => root.render(view))
  await act(() => button('Remove').click())
  const confirm = document.querySelector('[role="alertdialog"]')!
  expect(confirm.textContent).toContain('Their badge is cancelled.')
  expect(confirm.textContent).not.toMatch(/refund|fee/)
})

test('no badge can be removed until the convention has loaded', async () => {
  managed.mockReturnValue(undefined)
  roster.mockReturnValue([
    {
      registration: { _id: 'badge', entryStatus: 'confirmed' },
      playerName: 'Jordan Lee',
      isGuest: true,
      ticketTypeName: 'Day pass',
      paymentStatus: null,
    },
  ])
  const view = () => (
    <BadgeRosterView conventionId={'con' as Id<'conventions'>} />
  )
  await act(() => root.render(view()))
  expect(container.textContent).toContain('Jordan Lee')
  expect(button('Remove')).toBeUndefined()
  managed.mockReturnValue(convention)
  await act(() => root.render(view()))
  expect(button('Remove')).toBeDefined()
})

test.each(['completed', 'cancelled'] as const)(
  'no badge can be removed once the convention is %s',
  async (lifecycle) => {
    managed.mockReturnValue({ ...convention, lifecycle })
    roster.mockReturnValue([
      {
        registration: { _id: 'badge', entryStatus: 'confirmed' },
        playerName: 'Jordan Lee',
        isGuest: true,
        ticketTypeName: 'Day pass',
        paymentStatus: null,
      },
    ])
    await act(() =>
      root.render(
        <BadgeRosterView conventionId={'con' as Id<'conventions'>} />,
      ),
    )
    expect(container.textContent).toContain('Jordan Lee')
    expect(button('Remove')).toBeUndefined()
  },
)
