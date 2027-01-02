// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { getFunctionName } from 'convex/server'
import { TOKEN_VALIDATION_GRACE_MS } from '@paper-pairings/core'
import { AccountMenu } from './account-menu'
import type { FunctionReference } from 'convex/server'
import type { ReactNode } from 'react'
import { unmountDialogRoot } from '@/test/unmount-dialog-root'

const mocks = vi.hoisted(() => {
  const queries: Record<string, unknown> = {}
  return {
    auth: vi.fn(),
    authenticated: vi.fn(),
    create: vi.fn(),
    navigate: vi.fn(),
    read: vi.fn(),
    signOut: vi.fn(),
    refreshAuth: vi.fn(),
    setTheme: vi.fn(),
    toastError: vi.fn(),
    queries,
  }
})
vi.mock('convex/react', () => ({
  useQuery: (ref: FunctionReference<'query'>, args: unknown) => {
    if (args === 'skip') return undefined
    mocks.read(getFunctionName(ref))
    return mocks.queries[getFunctionName(ref)]
  },
  useMutation: () => mocks.create,
  useConvexAuth: () => ({ isAuthenticated: mocks.authenticated() }),
}))
vi.mock('sonner', () => ({ toast: { error: mocks.toastError } }))
vi.mock('@/lib/use-app-auth', () => ({ useAppAuth: mocks.auth }))
vi.mock('@/components/theme-provider', () => ({
  useTheme: () => ({ theme: 'system', setTheme: mocks.setTheme }),
}))
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mocks.navigate,
  Link: ({ to, children, ...props }: { to: string; children: ReactNode }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

const casey: {
  firstName: string
  lastName: string
  email: string
  imageUrl?: string
} = {
  firstName: 'Casey',
  lastName: 'Player',
  email: 'casey@example.test',
}
let root: ReturnType<typeof createRoot>
let host: HTMLDivElement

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
  localStorage.clear()
  history.replaceState(null, '', '/')
  mocks.authenticated.mockReturnValue(true)
  mocks.queries = {
    'organizations:listMine': [],
    'organizations:listSuspended': [],
  }
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await unmountDialogRoot(root)
  host.remove()
  vi.unstubAllGlobals()
})

async function render(user: typeof casey | null, loading = false) {
  const { signOut, refreshAuth } = mocks
  mocks.auth.mockReturnValue({ user, loading, signOut, refreshAuth })
  await act(() => root.render(<AccountMenu />))
}
async function openMenu() {
  await render(casey)
  const trigger = host.querySelector('button')!
  await act(() => {
    trigger.focus()
    trigger.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    )
  })
}
const links = () =>
  [...document.querySelectorAll('[role=menu] a')].map((a) =>
    a.getAttribute('href'),
  )
const item = (text: string) =>
  [...document.querySelectorAll<HTMLElement>('[role^=menuitem]')].find(
    (node) => node.textContent === text,
  )!

test('signed in, everything sits behind one button', async () => {
  await openMenu()
  expect(host.querySelectorAll('button, a')).toHaveLength(1)
  expect(document.querySelector('[role=menu]')!.textContent).toContain(
    'casey@example.test',
  )
  await act(() => item('Sign out').click())
  expect(mocks.signOut).toHaveBeenCalledOnce()
})

const dialog = () => document.querySelector<HTMLElement>('[role=dialog]')
// Radix returns focus on a timer after a menu or dialog closes.
const settleFocus = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 0)))
async function openCreateDialog() {
  await openMenu()
  await act(() => item('Create an organization').click())
}
async function submitName() {
  dialog()!.querySelector('input')!.value = 'Corner Games'
  await act(() => dialog()!.querySelector('form')!.requestSubmit())
}
const savedWorkspace = () =>
  localStorage.getItem('paper-pairings:selected-organization')

test('without an organization, creating one opens its workspace', async () => {
  mocks.create.mockResolvedValue({ organizationId: 'new-org' })
  await openMenu()
  expect(links()).toEqual(['/settings'])
  await act(() => item('Create an organization').click())
  await submitName()
  expect(mocks.create).toHaveBeenCalledWith({ name: 'Corner Games' })
  expect(savedWorkspace()).toBe('new-org')
  expect(mocks.navigate).toHaveBeenCalledWith({ to: '/admin' })
})

test('a refused name stays in the dialog', async () => {
  mocks.create.mockRejectedValue(new Error('Refused'))
  await openCreateDialog()
  await submitName()
  expect(mocks.toastError).toHaveBeenCalledOnce()
  expect(dialog()!.querySelector('input')!.value).toBe('Corner Games')
  expect(savedWorkspace()).toBeNull()
  expect(mocks.navigate).not.toHaveBeenCalled()
})

test.each([
  ['signs out', () => root.render(null)],
  [
    'opens a page still loading',
    () => history.pushState(null, '', '/settings'),
  ],
])('a slow create does not redirect someone who %s', async (_, leave) => {
  let finish!: (created: { organizationId: string }) => void
  mocks.create.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve
    }),
  )
  await openCreateDialog()
  await submitName()
  await act(leave)
  await act(() => Promise.resolve(finish({ organizationId: 'new-org' })))
  expect(savedWorkspace()).toBe('new-org')
  expect(mocks.navigate).not.toHaveBeenCalled()
})

test('focus goes to the create dialog, then back to the avatar', async () => {
  await openMenu()
  const avatar = host.querySelector('button')!
  // The dialog takes focus straight back, but selects the text typed so far.
  const steal = vi.spyOn(avatar, 'focus')
  await act(() => item('Create an organization').click())
  await settleFocus()
  expect(steal).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(dialog()!.querySelector('input'))
  await act(() =>
    dialog()!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    ),
  )
  await settleFocus()
  expect(dialog()).toBeNull()
  expect(document.activeElement).toBe(avatar)
})

test('membership stays unstated until Convex has the session', async () => {
  vi.useFakeTimers()
  try {
    mocks.authenticated.mockReturnValue(false)
    await openMenu()
    expect(mocks.read).not.toHaveBeenCalled()
    expect(links()).toEqual(['/settings'])
    expect(item('Create an organization')).toBeUndefined()
    // Its place is held until Convex gives up on the session.
    expect(item('Loading organizations')).toBeDefined()
    await act(() => vi.advanceTimersByTime(TOKEN_VALIDATION_GRACE_MS))
    expect(item('Loading organizations')).toBeUndefined()
  } finally {
    vi.useRealTimers()
  }
})

test('organizations are read only once someone reaches for the menu, without moving it', async () => {
  const { queries } = mocks
  mocks.queries = {}
  await render(casey)
  expect(mocks.read).not.toHaveBeenCalled()
  await openMenu()
  expect(mocks.read).toHaveBeenCalledWith('organizations:listMine')
  expect(mocks.read).toHaveBeenCalledWith('organizations:listSuspended')
  const items = () => document.querySelectorAll('[role=menuitem]').length
  const held = items()
  expect(item('Loading organizations').ariaDisabled).toBe('true')
  mocks.queries = queries
  await render(casey)
  expect(item('Loading organizations')).toBeUndefined()
  expect(item('Create an organization')).toBeDefined()
  expect(items()).toBe(held)
})

test.each([
  // React hears a pointer enter as a pointerover from outside.
  ['pointing at the avatar', 'pointerover', false],
  ['focusing the avatar', 'focusin', false],
  ['a press with no hover or focus first', 'pointerdown', true],
])('%s starts the organization reads', async (_, type, opens) => {
  await render(casey)
  const avatar = host.querySelector('button')!
  await act(() => {
    avatar.dispatchEvent(new MouseEvent(type, { bubbles: true }))
  })
  expect(mocks.read).toHaveBeenCalledWith('organizations:listMine')
  expect(document.querySelector('[role=menu]') !== null).toBe(opens)
})

test.each(['organizations:listMine', 'organizations:listSuspended'])(
  'a member found by %s gets the workspace link',
  async (query) => {
    mocks.queries[query] = [{}]
    await openMenu()
    expect(links()).toEqual(['/admin', '/settings'])
    expect(item('Create an organization')).toBeUndefined()
  },
)

test('choosing a theme applies it and keeps the menu open', async () => {
  await openMenu()
  expect(item('System').getAttribute('aria-checked')).toBe('true')
  await act(() => item('Dark').click())
  expect(mocks.setTheme).toHaveBeenCalledWith('dark')
  expect(document.querySelector('[role=menu]')).not.toBeNull()
})

test('a photo that fails to load falls back to the icon', async () => {
  await render({ ...casey, imageUrl: 'https://img.test/casey.png' })
  const photo = host.querySelector('img')!
  expect(photo.src).toBe('https://img.test/casey.png')
  await act(() => photo.dispatchEvent(new Event('error')))
  expect(host.querySelector('img')).toBeNull()
  expect(host.querySelector('button svg')).not.toBeNull()
})

test('signed out, sign-in stays visible', async () => {
  await render(null)
  const [signIn, theme] = host.querySelectorAll('button')
  expect(theme.textContent).toBe('Toggle theme')
  await act(() => signIn.click())
  expect(mocks.refreshAuth).toHaveBeenCalledOnce()
})
