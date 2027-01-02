// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { getFunctionName } from 'convex/server'
import { afterEach, expect, test, vi } from 'vitest'
import { ManagedTournamentProvider } from '../tournament-manager-context'
import type { FunctionReference } from 'convex/server'
import type * as Router from '@tanstack/react-router'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { ManagedTournament } from '@/components/organizer-workspace/managed-event'

// The player dialog as an organizer meets it: pressing a player's name
// anywhere in the manager opens it on that registration, the name links to
// the profile the server says is linkable, the decklist is fetched only when
// opened, and the status buttons are exactly the actions the server offers
// on the row, each sending its own mutation. Queries and mutations are
// stubbed at Convex's seam, so the test pins what the dialog asks for and
// sends rather than any backend behavior.

type State = {
  detail: unknown
  decklist: unknown
  // What dropping the player would do, as the confirmation loads it.
  dropReview: unknown
  queries: Array<string>
  mutations: Array<{ name: string; args: unknown }>
  onMutation: () => void
}

const state = vi.hoisted((): State => ({
  detail: undefined,
  decklist: undefined,
  dropReview: undefined,
  queries: [],
  mutations: [],
  onMutation: () => {},
}))

vi.mock('convex/react', () => ({
  useQuery: (query: FunctionReference<'query'>, args: unknown) => {
    if (args === 'skip') return undefined
    const name = getFunctionName(query)
    state.queries.push(name)
    if (name === 'tournaments/registrations:getRegistrationDetail') {
      return state.detail
    }
    if (name === 'tournaments/decklists:getDecklistForRegistration') {
      return state.decklist
    }
    if (name === 'tournaments/registrations:getDropReview') {
      return state.dropReview
    }
    // The disqualification review, still loading.
    if (name === 'tournaments/adjudication:preview') return undefined
    // The decklist's display clock follows the card catalog; none is loaded.
    if (name === 'cardCatalog:latest') return null
    throw new Error(`Unexpected query ${name}`)
  },
  useMutation: (mutation: FunctionReference<'mutation'>) => {
    const name = getFunctionName(mutation)
    return (args: unknown) => {
      state.mutations.push({ name, args })
      state.onMutation()
      return Promise.resolve(null)
    }
  },
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

// The router's Link needs a router; a plain anchor with the resolved path is
// all this looks at.
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof Router>()),
  Link: ({
    to,
    params,
    children,
    ...rest
  }: {
    to: string
    params?: Record<string, string>
    children?: React.ReactNode
  }) => (
    <a
      {...rest}
      href={to.replace(/\$(\w+)/g, (_, key: string) => params?.[key] ?? '')}
    >
      {children}
    </a>
  ),
}))

const { PlayerDialogProvider, PlayerNameButton } =
  await import('./player-dialog')

const registrationId = 'registration-1' as Id<'tournamentRegistrations'>

function detail(overrides: Record<string, unknown> = {}) {
  const { registration, ...rest } = overrides
  return {
    registration: {
      _id: registrationId,
      entryStatus: 'confirmed',
      participationStatus: 'active',
      admissionRevision: 'admission-1',
      createdAt: Date.UTC(2026, 11, 1, 18, 30),
      ...(registration as Record<string, unknown> | undefined),
    },
    playerName: 'Ada Lovelace',
    awaitingPlayerDetails: false,
    nameEffect: null,
    dropEffect: 'drop',
    dropToken: 'drop-1',
    disqualifyEffect: null,
    canReinstate: false,
    approveEffect: null,
    rejectEffect: null,
    waitlistEffect: null,
    paymentStatus: null,
    profile: { publicCode: 42, avatarUrl: null },
    standing: null,
    ...rest,
  }
}

// The drop would concede the match this player is in.
const concession = { dropToken: 'review-1', concedes: true, refundCount: 0 }

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>
// Renders the page again, as a live query update would.
let refresh: () => void
// Whether the list still holds the player's name.
let listed = true

async function mount(
  tournament: Partial<ManagedTournament> = { decklistRequired: true },
) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  refresh = () =>
    root.render(
      <ManagedTournamentProvider
        value={{
          publicCode: '7K3M9Q',
          tournamentId: 'tournament-1' as Id<'tournaments'>,
          tournament: tournament as ManagedTournament,
        }}
      >
        <PlayerDialogProvider>
          {listed ? (
            <PlayerNameButton registrationId={registrationId} name="Ada" />
          ) : null}
        </PlayerDialogProvider>
      </ManagedTournamentProvider>,
    )
  await act(refresh)
}

afterEach(async () => {
  await act(() => root.unmount())
  container.remove()
  document.body.innerHTML = ''
  state.detail = undefined
  state.decklist = undefined
  state.dropReview = undefined
  state.queries.length = 0
  state.mutations.length = 0
  state.onMutation = () => {}
  listed = true
  vi.unstubAllGlobals()
})

async function openDialog() {
  const trigger = container.querySelector('button')
  if (!trigger) throw new Error('player name button not found')
  await act(() => trigger.click())
}

function dialog() {
  const element = document.body.querySelector<HTMLElement>('[role="dialog"]')
  if (!element) throw new Error('dialog not found')
  return element
}

function dialogButtons() {
  return Array.from(dialog().querySelectorAll('button'))
    .map((button) => button.textContent.trim())
    .filter((label) => label !== 'Close')
}

async function press(scope: HTMLElement, label: string) {
  const button = Array.from(scope.querySelectorAll('button')).find(
    (candidate) => candidate.textContent.trim() === label,
  )
  if (!button) throw new Error(`${label} button not found`)
  await act(() => button.click())
}

test('pressing a name opens the dialog on that registration, with the name linking to the profile', async () => {
  state.detail = detail({
    registration: { decklistId: 'decklist-1', deckName: 'Izzet Phoenix' },
    standing: {
      rank: 3,
      matchPoints: 6,
      matchWins: 2,
      matchLosses: 1,
      matchDraws: 0,
    },
  })
  await mount()
  expect(document.body.querySelector('[role="dialog"]')).toBeNull()

  await openDialog()

  const profileLink = dialog().querySelector('a')
  expect(profileLink?.getAttribute('href')).toBe('/users/42')
  expect(profileLink?.textContent).toContain('Ada Lovelace')
  const text = dialog().textContent
  expect(text).toContain('Player #42')
  expect(text).toContain('active')
  expect(text).toContain('Rank 3')
  expect(text).toContain('2–1–0')
  expect(text).toContain('Izzet Phoenix')
  // A free event shows no payment row.
  expect(text).not.toContain('Payment')
})

test('closing the dialog returns focus to the name that opened it', async () => {
  state.detail = detail()
  await mount()
  await openDialog()
  expect(dialog().contains(document.activeElement)).toBe(true)

  await press(dialog(), 'Close')

  expect(document.body.querySelector('[role="dialog"]')).toBeNull()
  await vi.waitFor(() =>
    expect(document.activeElement).toBe(container.querySelector('button')),
  )
})

test('closing the dialog stays on the page when the name has left its list', async () => {
  const view = document.body.appendChild(document.createElement('div'))
  // As AdminViewsLayout renders it.
  view.dataset.slot = 'admin-view'
  state.detail = detail()
  await mount()
  await openDialog()
  listed = false
  await act(refresh)

  await press(dialog(), 'Close')

  await vi.waitFor(() => expect(document.activeElement).toBe(view))
  // It is focusable only while it holds that focus.
  await act(() => view.blur())
  expect(view.hasAttribute('tabindex')).toBe(false)
})

test('a refused action that asks nothing first keeps its focus', async () => {
  state.detail = detail({
    dropEffect: null,
    dropToken: null,
    approveEffect: 'pending',
  })
  state.onMutation = () => {
    // Chrome drops focus from a button as it is disabled; jsdom does not.
    ;(document.activeElement as HTMLElement).blur()
    throw new Error('Refused')
  }
  await mount()
  await openDialog()
  const approve = Array.from(dialog().querySelectorAll('button')).find(
    (button) => button.textContent.trim() === 'Approve registration',
  )!
  approve.focus()
  await act(() => approve.click())
  await vi.waitFor(() => expect(document.activeElement).toBe(approve))
})

test('cancelling a confirmation returns focus to the action that opened it', async () => {
  state.detail = detail({
    nameEffect: 'name',
    disqualifyEffect: 'disqualify',
    rejectEffect: 'remove',
  })
  await mount()
  await openDialog()

  for (const label of [
    'Continue as guest',
    'Drop player',
    'Disqualify player',
    'Reject registration',
  ]) {
    await press(dialog(), label)
    const confirm = Array.from(
      document.body.querySelectorAll<HTMLElement>(
        '[role="alertdialog"], [role="dialog"]',
      ),
    ).at(-1)!
    expect(confirm, label).not.toBe(dialog())
    await act(() =>
      confirm.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      ),
    )
    await vi.waitFor(() =>
      expect(document.activeElement?.textContent, label).toBe(label),
    )
    expect(dialog().contains(document.activeElement), label).toBe(true)
  }
})

// The live row can lose the action before or after the confirmation closes.
test.each(['before', 'after'])(
  'a change that removes its own button %s closing keeps focus in the dialog',
  async (order) => {
    const dropped = detail({
      registration: { participationStatus: 'dropped' },
      dropEffect: null,
      dropToken: null,
    })
    state.detail = detail()
    state.dropReview = concession
    if (order === 'before') {
      state.onMutation = () => {
        state.detail = dropped
        refresh()
      }
    }
    await mount()
    await openDialog()
    await press(dialog(), 'Drop player')
    await press(
      document.body.querySelector<HTMLElement>('[role="alertdialog"]')!,
      'Drop player',
    )
    expect(document.body.querySelector('[role="alertdialog"]')).toBeNull()
    if (order === 'after') {
      await vi.waitFor(() =>
        expect(document.activeElement?.textContent).toBe('Drop player'),
      )
      state.detail = dropped
      await act(refresh)
    }

    expect(dialogButtons()).toEqual([])
    await vi.waitFor(() =>
      expect(dialog().contains(document.activeElement)).toBe(true),
    )
  },
)

test.each(['pressed and cancelled', 'only focused'])(
  'a change that refuses a button that was %s keeps focus in the dialog',
  async (use) => {
    const dropped = {
      registration: { participationStatus: 'dropped' as const },
      dropEffect: null,
      dropToken: null,
    }
    state.detail = detail({
      ...dropped,
      canReinstate: true,
      reinstateVersion: 1,
    })
    await mount()
    await openDialog()
    if (use === 'only focused') {
      Array.from(dialog().querySelectorAll('button'))
        .find((button) => button.textContent.trim() === 'Reinstate player')!
        .focus()
    } else {
      await press(dialog(), 'Reinstate player')
      await press(
        document.body.querySelector<HTMLElement>('[role="alertdialog"]')!,
        'Cancel',
      )
    }
    await vi.waitFor(() =>
      expect(document.activeElement?.textContent).toBe('Reinstate player'),
    )

    state.detail = detail({
      ...dropped,
      canReinstate: false,
      reinstateRefusal: 'This player has no draft seat.',
    })
    await act(refresh)

    // Left on the disabled button, a browser would then drop it to the page.
    expect(dialogButtons()).toContain('Reinstate player')
    expect(document.activeElement?.tagName).toBe('SECTION')
  },
)

test('a match scored during a drop confirmation closes it and keeps focus in the dialog', async () => {
  state.detail = detail()
  state.dropReview = concession
  await mount()
  await openDialog()
  await press(dialog(), 'Drop player')
  expect(document.body.querySelector('[role="alertdialog"]')).not.toBeNull()

  state.dropReview = { dropToken: 'review-2', concedes: false, refundCount: 0 }
  await act(refresh)
  expect(document.body.querySelector('[role="alertdialog"]')).toBeNull()
  expect(state.mutations).toEqual([])
  await vi.waitFor(() =>
    expect(document.activeElement?.textContent).toBe('Drop player'),
  )
})

test('a disqualified player reads as unranked, with their record', async () => {
  state.detail = detail({
    registration: { participationStatus: 'disqualified' },
    standing: {
      rank: null,
      matchPoints: 3,
      matchWins: 1,
      matchLosses: 0,
      matchDraws: 0,
    },
  })
  await mount()
  await openDialog()
  expect(dialog().textContent).toContain('Unranked · 1–0–0 · 3 points')
})

test('an entry with no linkable profile shows its name as plain text', async () => {
  state.detail = detail({
    profile: null,
    playerName: 'gary@example.test',
    awaitingPlayerDetails: true,
    nameEffect: 'name',
  })
  await mount()
  await openDialog()

  expect(dialog().querySelector('a')).toBeNull()
  expect(dialog().textContent).toContain('gary@example.test')
  expect(dialog().textContent).toContain('Awaiting player details')
  expect(dialogButtons()).toEqual(['Continue as guest', 'Drop player'])
})

test('the full decklist is fetched only once the organizer opens it', async () => {
  state.detail = detail({
    registration: { decklistId: 'decklist-1', deckName: 'Burn' },
  })
  state.decklist = {
    submissionOpen: false,
    decklist: {
      maindeck: [
        { name: 'Lightning Bolt', quantity: 4 },
        { name: 'Mountain', quantity: 20 },
      ],
      sideboard: [{ name: 'Pyroblast', quantity: 3 }],
      companion: 'Keruga, the Macrosage',
      updatedAt: Date.UTC(2026, 11, 2, 9, 0),
    },
  }
  await mount()
  await openDialog()
  expect(state.queries).not.toContain(
    'tournaments/decklists:getDecklistForRegistration',
  )
  expect(dialog().textContent).not.toContain('Lightning Bolt')

  await press(dialog(), 'View decklist')

  expect(state.queries).toContain(
    'tournaments/decklists:getDecklistForRegistration',
  )
  const text = dialog().textContent
  expect(text).toContain('Maindeck24')
  expect(text).toContain('Sideboard3')
  expect(text).toContain('Lightning Bolt')
  expect(text).toContain('Pyroblast')
  expect(text).toContain('Declared Companion · Keruga, the Macrosage')

  await press(dialog(), 'Hide decklist')
  expect(dialog().textContent).not.toContain('Lightning Bolt')
})

test('a missing list reads "Not submitted" only where the event collects decklists', async () => {
  state.detail = detail()
  await mount({ decklistRequired: true })
  await openDialog()
  expect(dialog().textContent).toContain('Not submitted')
  expect(dialogButtons()).not.toContain('View decklist')
  await act(() => root.unmount())
  container.remove()

  await mount({ decklistRequired: false })
  await openDialog()
  expect(dialog().textContent).not.toContain('Decklist')
})

test('a paid event shows the payment status', async () => {
  state.detail = detail({ paymentStatus: 'paid' })
  await mount({ decklistRequired: false, entryFeeCents: 1500 })
  await openDialog()
  expect(dialog().textContent).toContain('Payment')
  expect(dialog().textContent).toContain('Paid')
})

test('the status buttons are the actions the server offers, and each sends its own mutation', async () => {
  // A pending application: approve, waitlist, or reject — and no drop, which
  // the server does not offer on an entry that holds no seat.
  state.detail = detail({
    registration: { entryStatus: 'pending', participationStatus: undefined },
    dropEffect: null,
    approveEffect: 'pending',
    waitlistEffect: 'waitlist',
    rejectEffect: 'decline',
  })
  await mount()
  await openDialog()
  expect(dialogButtons()).toEqual([
    'Approve registration',
    'Move to waitlist',
    'Reject registration',
  ])

  await press(dialog(), 'Approve registration')
  await press(dialog(), 'Move to waitlist')
  expect(state.mutations).toEqual([
    {
      name: 'tournaments/registrations:approveRegistration',
      args: { registrationId, expectedRevision: 'admission-1' },
    },
    {
      name: 'tournaments/registrations:waitlistRegistration',
      args: { registrationId, expectedRevision: 'admission-1' },
    },
  ])

  // Rejecting asks first, then sends.
  state.mutations.length = 0
  await press(dialog(), 'Reject registration')
  expect(state.mutations).toEqual([])
  const confirm = document.body.querySelector<HTMLElement>(
    '[role="alertdialog"]',
  )
  if (!confirm) throw new Error('confirmation not found')
  expect(confirm.textContent).toContain('Reject Ada Lovelace?')
  await press(confirm, 'Reject registration')
  expect(state.mutations).toEqual([
    {
      name: 'tournaments/registrations:rejectRegistration',
      args: { registrationId, expectedRevision: 'admission-1' },
    },
  ])
})

test('a cancelled entry can be restored, a dropped player reinstated after asking, and a drop is sent after asking', async () => {
  state.detail = detail({
    registration: { entryStatus: 'cancelled', participationStatus: undefined },
    dropEffect: null,
    dropToken: null,
    canRestore: true,
  })
  await mount()
  await openDialog()
  expect(dialogButtons()).toEqual(['Restore registration'])
  await press(dialog(), 'Restore registration')
  expect(state.mutations).toEqual([
    {
      name: 'tournaments/registrations:reinstateRegistration',
      args: { registrationId, expectedRevision: 'admission-1' },
    },
  ])
  await act(() => root.unmount())
  container.remove()
  state.mutations.length = 0

  state.detail = detail({
    registration: { participationStatus: 'dropped' },
    dropEffect: null,
    dropToken: null,
    canReinstate: true,
    reinstateVersion: 3,
  })
  await mount()
  await openDialog()
  expect(dialogButtons()).toEqual(['Reinstate player'])
  await press(dialog(), 'Reinstate player')
  expect(state.mutations).toEqual([])
  const reinstate = document.body.querySelector<HTMLElement>(
    '[role="alertdialog"]',
  )
  if (!reinstate) throw new Error('confirmation not found')
  await press(reinstate, 'Reinstate player')
  expect(state.mutations).toEqual([
    {
      name: 'tournaments/registrations:reinstateRegistration',
      args: {
        registrationId,
        expectedRevision: 'admission-1',
        expectedEffect: 'reinstate',
        expectedReinstateVersion: 3,
      },
    },
  ])
  await act(() => root.unmount())
  container.remove()
  state.mutations.length = 0

  state.detail = detail()
  await mount()
  await openDialog()
  expect(dialogButtons()).toEqual(['Drop player'])
  // Their match is read once staff ask to drop them, not while they look.
  expect(state.queries).not.toContain('tournaments/registrations:getDropReview')
  await press(dialog(), 'Drop player')
  const confirm = document.body.querySelector<HTMLElement>(
    '[role="alertdialog"]',
  )
  if (!confirm) throw new Error('confirmation not found')
  expect(confirm.textContent).toContain('Checking their current match…')
  await press(confirm, 'Drop player')
  expect(state.mutations).toEqual([])

  state.dropReview = concession
  await act(refresh)
  expect(confirm.textContent).toContain('conceded to their opponent')
  await press(confirm, 'Drop player')
  expect(state.mutations).toEqual([
    {
      name: 'tournaments/registrations:dropRegistration',
      args: { registrationId, expectedDropToken: 'review-1' },
    },
  ])
})

test('a finished event offers no status changes, and a vanished registration says so', async () => {
  state.detail = detail({ dropEffect: null, dropToken: null })
  await mount()
  await openDialog()
  expect(dialogButtons()).toEqual([])
  expect(dialog().textContent).toContain(
    'No status changes are available for this player right now.',
  )
  await act(() => root.unmount())
  container.remove()

  state.detail = null
  await mount()
  await openDialog()
  expect(dialog().textContent).toContain('This registration no longer exists.')
})

test('outside a provider the name is plain text', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(() =>
    root.render(
      <PlayerNameButton registrationId={registrationId} name="Ada" />,
    ),
  )
  expect(container.querySelector('button')).toBeNull()
  expect(container.textContent).toBe('Ada')
})

test('a dropped player who missed the draft shows why they cannot be reinstated', async () => {
  const refusal = 'This player has no draft seat.'
  state.detail = detail({
    registration: { participationStatus: 'dropped' },
    dropEffect: null,
    dropToken: null,
    reinstateRefusal: refusal,
  })
  await mount()
  await openDialog()
  const button = Array.from(dialog().querySelectorAll('button')).find(
    ({ textContent }) => textContent === 'Reinstate player',
  )!
  expect(button.disabled).toBe(true)
  expect(
    document.getElementById(button.getAttribute('aria-describedby')!)
      ?.textContent,
  ).toBe(refusal)
})
