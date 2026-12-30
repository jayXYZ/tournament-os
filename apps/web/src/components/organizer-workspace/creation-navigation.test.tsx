// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from '@tanstack/react-router'
import { getFunctionName } from 'convex/server'
import { AdminBreadcrumb } from './admin-breadcrumb'
import { AdminHeader } from './admin-sidebar'
import {
  CreateConventionEventView,
  CreateTournamentView,
} from './create-tournament-view'
import { OrganizationProvider, useOrganization } from './organization-context'
import type { FunctionReference } from 'convex/server'
import type { ReactNode } from 'react'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import { SidebarProvider } from '@/components/ui/sidebar'
import { WorkspaceSubnav } from '@/components/shared/workspace-subnav'

const { create, organizations, signOut } = vi.hoisted(() => ({
  signOut: vi.fn(),
  create: vi.fn(),
  organizations: ['one', 'two'].map((_id) => ({
    organization: { _id, name: _id },
    membership: { role: 'owner' },
  })),
}))
vi.mock('convex/react', () => ({
  useQuery: (ref: FunctionReference<'query'>) =>
    ({
      'organizations:listMine': organizations,
      'conventions/lifecycle:getManagedConvention': {
        convention: {
          _id: 'con',
          publicCode: 'SUMCON',
          organizationId: 'one',
          name: 'Summer Con',
          startDate: Date.UTC(2027, 4, 10, 14),
          timeZone: 'America/New_York',
        },
      },
    })[getFunctionName(ref)],
  useMutation: () => create,
  usePaginatedQuery: () => ({ results: [], status: 'Exhausted' }),
}))
vi.mock('@/lib/use-app-auth', () => ({
  useAppAuth: () => ({ user: null, signOut }),
}))
vi.mock('@/components/mode-toggle', () => ({ ModeToggle: () => null }))
vi.mock('./convention-manager/convention-manager-context', () => ({
  useManagedConvention: () => ({ conventionId: 'con', publicCode: 'SUMCON' }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

let root: ReturnType<typeof createRoot>
let container: HTMLDivElement
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('scrollTo', () => {})
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }))
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.clearAllMocks()
  container = document.body.appendChild(document.createElement('div'))
  root = createRoot(container)
})
afterEach(async () => {
  await act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

async function show(path: string, children: ReactNode) {
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => children,
      notFoundComponent: () => null,
    }),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  await act(async () => {
    await router.load()
    root.render(<RouterProvider router={router} />)
  })
}

test.each([
  ['/admin/tournaments/new', 'TournamentsCreate tournament'],
  ['/admin/tournaments/new/', 'TournamentsCreate tournament'],
  ['/admin/conventions/SUMCON/events', 'ConventionsSummer ConEvents'],
  ['/admin/conventions/SUMCON/events/', 'ConventionsSummer ConEvents'],
  ['/admin/conventions/SUMCON/events/new', 'ConventionsSummer ConCreate event'],
  [
    '/admin/conventions/SUMCON/events/new/',
    'ConventionsSummer ConCreate event',
  ],
])('names the page at %s', async (path, trail) => {
  await show(path, <AdminBreadcrumb />)
  expect(container.textContent).toBe(trail)
})

test.each([
  ['/c', 'Overview'],
  ['/c/events', 'Events'],
  ['/c/events/new', 'Events'],
])('announces one current section at %s', async (path, label) => {
  await show(
    path,
    <WorkspaceSubnav
      items={[
        { label: 'Overview', href: '/c' },
        { label: 'Events', href: '/c/events' },
      ]}
    />,
  )
  for (const selector of ['[aria-current]', '[data-active=true]'])
    expect(
      Array.from(container.querySelectorAll(selector), (el) => el.textContent),
    ).toEqual([label])
})

const field = (id: string) =>
  container.querySelector<HTMLInputElement>('#tournament-' + id)!
const change = (id: string, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(field(id), value)
    field(id).dispatchEvent(new Event('input', { bubbles: true }))
  })

function Switch() {
  const { selectOrganization, selectedOrganizationId } = useOrganization()
  return (
    <button
      id="switch"
      onClick={() => selectOrganization('two' as Id<'organizations'>)}
    >
      {selectedOrganizationId}
    </button>
  )
}

test('switching organization asks before discarding a draft, and waits for a submission', async () => {
  const confirm = vi.fn(() => false)
  vi.stubGlobal('confirm', confirm)
  await show(
    '/',
    <OrganizationProvider>
      <Switch />
      <CreateTournamentView />
    </OrganizationProvider>,
  )
  const button = () => container.querySelector<HTMLButtonElement>('#switch')!
  change('name', 'Modern')
  change('start', '2027-05-10T10:00')

  act(() => button().click())
  expect(confirm).toHaveBeenCalledOnce()
  expect(button().textContent).toBe('one')
  expect(field('name').value).toBe('Modern')

  let fail!: (reason: Error) => void
  create.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
  await act(() =>
    container.querySelector<HTMLButtonElement>('button[type=submit]')!.click(),
  )
  act(() => button().click())
  expect(confirm).toHaveBeenCalledOnce()
  expect(button().textContent).toBe('one')
  await act(async () => {
    fail(new Error('offline'))
    await Promise.resolve()
  })
  expect(field('name').value).toBe('Modern')

  confirm.mockReturnValue(true)
  act(() => button().click())
  expect(button().textContent).toBe('two')
  expect(field('name').value).toBe('')
  // The new form is untouched, so nothing asks again.
  expect(confirm).toHaveBeenCalledTimes(2)
})

async function clickSignOut() {
  const menu = Array.from(container.querySelectorAll('button')).find((node) =>
    node.textContent.includes('Open user menu'),
  )!
  await act(() =>
    menu.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    ),
  )
  const item = Array.from(
    document.querySelectorAll<HTMLElement>('[role=menuitem]'),
  ).find((node) => node.textContent === 'Sign out')!
  await act(() => item.click())
}

test.each([
  ['standalone', CreateTournamentView],
  ['convention', CreateConventionEventView],
])('signing out asks once before discarding a %s draft', async (kind, View) => {
  const confirm = vi.fn(() => false)
  vi.stubGlobal('confirm', confirm)
  await show(
    '/admin/tournaments/new',
    <OrganizationProvider>
      <SidebarProvider>
        <AdminHeader />
        <Switch />
        <View />
      </SidebarProvider>
    </OrganizationProvider>,
  )
  change('name', 'Modern')
  await clickSignOut()
  expect(confirm).toHaveBeenCalledOnce()
  expect(signOut).not.toHaveBeenCalled()
  expect(field('name').value).toBe('Modern')

  if (kind === 'convention') {
    // The convention fixes the organization, so switching discards nothing.
    act(() => container.querySelector<HTMLButtonElement>('#switch')!.click())
    expect(container.querySelector('#switch')!.textContent).toBe('two')
    expect(confirm).toHaveBeenCalledOnce()
    expect(field('name').value).toBe('Modern')
  }

  confirm.mockReturnValue(true)
  await clickSignOut()
  expect(signOut).toHaveBeenCalledOnce()
  // The draft is gone, so the redirect that follows has nothing to ask about.
  expect(field('name').value).toBe('')
  await clickSignOut()
  expect(signOut).toHaveBeenCalledTimes(2)
  expect(confirm).toHaveBeenCalledTimes(2)
})
