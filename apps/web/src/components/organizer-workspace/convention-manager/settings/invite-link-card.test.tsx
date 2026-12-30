// @vitest-environment jsdom

import { defaultParseSearch } from '@tanstack/react-router'
import { getFunctionName } from 'convex/server'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { InviteLinkCard } from './invite-link-card'
import type {
  Doc,
  Id,
} from '@paper-pairings/backend/convex/_generated/dataModel'
import type { FunctionReference } from 'convex/server'
import type { Root } from 'react-dom/client'
import { unmountDialogRoot } from '@/test/unmount-dialog-root'

const state = vi.hoisted(() => ({
  invite: null as { code: string } | null | undefined,
  write: vi.fn(),
}))
vi.mock('convex/react', () => ({
  useQuery: () => state.invite,
  useMutation: (ref: FunctionReference<'mutation'>) => (args: unknown) =>
    state.write(getFunctionName(ref), args),
}))

const live = { code: 'ABCDEFGHJK' }
let root: Root
let container: HTMLDivElement

beforeEach(() => {
  vi.stubEnv('VITE_WEB_APP_ORIGIN', 'https://events.example.test/')
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  state.write.mockReset().mockResolvedValue(null)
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
  invite: typeof state.invite,
  fields: Partial<Doc<'conventions'>> = {},
) {
  state.invite = invite
  const convention = {
    _id: 'convention' as Id<'conventions'>,
    publicCode: '7K3M9Q',
    visibility: 'private',
    lifecycle: 'registration',
    ...fields,
  } as Doc<'conventions'>
  act(() => root.render(<InviteLinkCard convention={convention} />))
}

function button(label: string, within: ParentNode = container) {
  return [...within.querySelectorAll('button')].find(
    (candidate) => candidate.textContent === label,
  )
}

test('creating asks nothing, and the link is the convention page with its code', async () => {
  render(null)
  await act(() => Promise.resolve(button('Create invite link')!.click()))
  expect(state.write).toHaveBeenCalledExactlyOnceWith(
    'conventions/invites:createInviteLink',
    { conventionId: 'convention' },
  )
  render(live)
  expect(container.querySelector('input')?.value).toBe(
    'https://events.example.test/conventions/7K3M9Q?invite=ABCDEFGHJK',
  )
})

// The router reads ?invite= back with its own parser, which turns a
// number-like value into a number unless the link quotes it.
test.each(['ABCDEFGHJK', '1234567890', '12345678E1', '0123456789'])(
  'the code %s survives the trip through the URL',
  (code) => {
    render({ code })
    const url = new URL(container.querySelector('input')!.value)
    expect(defaultParseSearch(url.search)).toEqual({ invite: code })
  },
)

test.each([
  ['Regenerate', 'Regenerate', 'conventions/invites:regenerateInviteLink'],
  ['Disable', 'Disable link', 'conventions/invites:disableInviteLink'],
])('%s runs only once confirmed', async (label, action, name) => {
  render(live)
  act(() => button(label)!.click())
  expect(state.write).not.toHaveBeenCalled()
  const dialog = document.querySelector('[role="alertdialog"]')!
  expect(dialog.textContent).toContain('every copy you')
  await act(() => Promise.resolve(button(action, dialog)!.click()))
  expect(state.write).toHaveBeenCalledExactlyOnceWith(name, {
    conventionId: 'convention',
  })
})

test('disabling a public convention link does not claim to close its page', () => {
  render(live, { visibility: 'public' })
  act(() => button('Disable')!.click())
  const dialog = document.querySelector('[role="alertdialog"]')!
  expect(dialog.textContent).toContain('stays open to everyone')
})

test('disabling a draft link does not claim its page is open', () => {
  render(live, { visibility: 'public', lifecycle: 'setup' })
  act(() => button('Disable')!.click())
  const dialog = document.querySelector('[role="alertdialog"]')!
  expect(dialog.textContent).toContain('stops working as an invite')
  expect(dialog.textContent).not.toContain('stays open')
})

test('a public convention shows the card only while a link is live', () => {
  render(null, { visibility: 'public' })
  expect(container.textContent).toBe('')
  render(live, { visibility: 'public' })
  expect(container.textContent).toContain('will still work if you switch')
  expect(button('Disable')).toBeDefined()
})

test('a link stays revocable, and only revocable, once the convention is over', () => {
  render(live, { lifecycle: 'cancelled' })
  expect(button('Regenerate')!.disabled).toBe(true)
  expect(button('Disable')!.disabled).toBe(false)
  render(null, { lifecycle: 'cancelled' })
  expect(button('Create invite link')!.disabled).toBe(true)
})

test('an unpublished convention says when its link starts working', () => {
  render(live, { lifecycle: 'setup' })
  expect(container.textContent).toContain('once you publish the convention')
})

test('without a public origin the link cannot be shared but can be revoked', () => {
  vi.stubEnv('VITE_WEB_APP_ORIGIN', 'not an origin')
  render(live)
  expect(container.querySelector('input')).toBeNull()
  expect(container.textContent).toContain('configure the public join address')
  expect(button('Disable')!.disabled).toBe(false)
})
