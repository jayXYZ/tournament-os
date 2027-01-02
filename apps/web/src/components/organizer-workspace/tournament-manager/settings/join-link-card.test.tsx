// @vitest-environment jsdom

import { act, forwardRef } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { JoinLinkCard } from './join-link-card'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { FunctionReference } from 'convex/server'
import type { Root } from 'react-dom/client'
import type { ManagedTournament } from '@/components/organizer-workspace/managed-event'
import { unmountDialogRoot } from '@/test/unmount-dialog-root'

// What a scanner would read: each QR component renders the value it was
// asked to encode, so the test checks the encoded URL itself, not the text
// printed beside it.
vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value }: { value: string }) => (
    <svg data-qr="svg" data-value={value} />
  ),
  QRCodeCanvas: forwardRef<HTMLCanvasElement, { value: string }>(
    ({ value }, ref) => (
      <canvas ref={ref} data-qr="canvas" data-value={value} />
    ),
  ),
}))

// The private event's invite, as getInviteLink would return it.
let invite: { code: string } | null = { code: 'ABCDEFGHJK' }
// The series, as forTournament would return it.
const openSession = () => ({
  ...tournament('public'),
  name: 'Friday Pod #3',
  seriesId: 'series' as Id<'eventSeries'>,
  startDate: 86_399_999,
  onDemand: { opensAt: 0, closesAt: 86_399_999 },
})
const series = (newest: Partial<ManagedTournament> = {}) => ({
  name: 'Friday Pod',
  publicCode: 'PDS234',
  repeats: true,
  newest: { ...openSession(), ...newest },
  registering: openSession(),
  line: null,
  upcoming: [openSession(), ...others],
})
let newest: Partial<ManagedTournament> = {}
let others: Array<ManagedTournament> = []
vi.mock('convex/react', async () => {
  const { getFunctionName } = await import('convex/server')
  return {
    useQuery: (query: FunctionReference<'query'>, args: unknown) =>
      args === 'skip'
        ? undefined
        : getFunctionName(query) === 'series:forTournament'
          ? series(newest)
          : invite,
    useMutation: () => vi.fn(),
  }
})

function tournament(
  visibility: ManagedTournament['visibility'],
): ManagedTournament {
  return {
    _id: 'tournament' as Id<'tournaments'>,
    _creationTime: 0,
    name: 'Store Championship',
    publicCode: '7K3M9Q',
    organizationId: 'organization' as Id<'organizations'>,
    createdBy: 'user' as Id<'users'>,
    visibility,
    lifecycle: 'upcoming',
    registration: 'open',
    startDate: 0,
    timeZone: 'America/New_York',
    playerCapacity: 16,
    format: 'standard',
    isTestEvent: false,
    autoPublishPairings: false,
    decklistRequired: false,
    enforceDecklistLegality: true,
    registrationRequiresApproval: false,
    confirmedRegistrationCount: 0,
    seed: 1,
    updatedAt: 0,
  }
}

let root: Root
let container: HTMLDivElement

beforeEach(() => {
  vi.stubEnv('VITE_WEB_APP_ORIGIN', 'https://events.example.test/')
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  newest = {}
  others = []
  invite = { code: 'ABCDEFGHJK' }
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await unmountDialogRoot(root)
  container.remove()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

function render(
  visibility: ManagedTournament['visibility'],
  change: Partial<ManagedTournament> = {},
) {
  act(() => {
    root.render(
      <JoinLinkCard tournament={{ ...tournament(visibility), ...change }} />,
    )
  })
}

function dialog() {
  return document.body.querySelector('[role="dialog"]')
}

// Every QR rendering on the page, sorted by kind: the hidden canvas the PNG
// download comes from, then the dialog's and the print sheet's SVGs (their
// DOM order depends on when each portal mounted).
function encodedValues() {
  return [...document.body.querySelectorAll('[data-qr]')]
    .map((element) => [
      element.getAttribute('data-qr'),
      element.getAttribute('data-value'),
    ])
    .sort(([a], [b]) => (a ?? '').localeCompare(b ?? ''))
}

function openQrDialog() {
  const button = [...container.querySelectorAll('button')].find(
    (candidate) => candidate.textContent === 'Show QR code',
  )
  expect(button).toBeDefined()
  act(() => {
    button!.click()
  })
  expect(dialog()).not.toBeNull()
}

test('a public event encodes its public code in every QR rendering', () => {
  render('public')
  openQrDialog()
  expect(document.querySelector('[data-print-sheet]')?.textContent).toContain(
    'America/New_York',
  )
  const url = 'https://events.example.test/join/7K3M9Q'
  expect(encodedValues()).toEqual([
    ['canvas', url],
    ['svg', url],
    ['svg', url],
  ])
})

test('an open QR dialog stays open and switches codes when the event goes private', () => {
  render('public')
  openQrDialog()

  render('private')
  expect(dialog()).not.toBeNull()
  const url = 'https://events.example.test/join/ABCDEFGHJK'
  expect(encodedValues()).toEqual([
    ['canvas', url],
    ['svg', url],
    ['svg', url],
  ])
})

test('an invalid canonical origin leaves no printable or copyable preview URL', () => {
  vi.stubEnv('VITE_WEB_APP_ORIGIN', 'https://events.example.test/preview')
  render('public')
  expect(container.textContent).toContain('configure the public join address')
  expect(container.querySelector('input')).toBeNull()
  expect(container.textContent).not.toContain('Show QR code')
})

test('a session prints its series’ code and name, even once it has started', () => {
  // Started and since made private. The open session decides what is shared.
  render('private', {
    name: 'Friday Pod',
    lifecycle: 'in_progress',
    seriesId: 'series' as Id<'eventSeries'>,
  })
  openQrDialog()
  const url = 'https://events.example.test/join/PDS234'
  expect(encodedValues().map(([, value]) => value)).toEqual([url, url, url])
  const sheet = document.querySelector('[data-print-sheet]')!.textContent
  expect(sheet).toContain('Friday Pod')
  expect(sheet).not.toContain('#3')
  expect(sheet).toContain('On demand · Wednesday, December 31, 1969, 7:00 PM')
})

const session = {
  name: 'Friday Pod',
  seriesId: 'series' as Id<'eventSeries'>,
}
const buttons = () =>
  [...container.querySelectorAll('button')].map((button) => [
    button.textContent,
    button.disabled,
  ])

test('a private series’ invite can be replaced after its newest session is cancelled', () => {
  newest = { visibility: 'private', lifecycle: 'cancelled' }
  render('private', session)
  expect(buttons()).toContainEqual(['Regenerate', false])
  expect(buttons()).toContainEqual(['Disable', false])
  // An earlier session still has room, so there is something to scan.
  openQrDialog()
  const url = 'https://events.example.test/join/ABCDEFGHJK'
  expect(encodedValues().map(([, value]) => value)).toEqual([url, url, url])
  expect(document.querySelector('[data-print-sheet]')!.textContent).toContain(
    'On demand · Wednesday, December 31, 1969, 7:00 PM',
  )
})

test('a public series still shows an invite link left from a private session', () => {
  render('public', session)
  expect(container.textContent).toContain('Invite link')
  expect(buttons()).toContainEqual(['Disable', false])
  expect(buttons().filter(([label]) => label === 'Show QR code')).toHaveLength(
    1,
  )
})

test('a public series offers an invite link only while a session is private', () => {
  invite = null
  render('public', session)
  expect(container.textContent).not.toContain('Create invite link')
  others = [{ ...openSession(), visibility: 'private' }]
  render('public', session)
  expect(buttons()).toContainEqual(['Create invite link', false])
})
