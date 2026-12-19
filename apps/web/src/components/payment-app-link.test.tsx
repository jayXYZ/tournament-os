// @vitest-environment jsdom
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import type { ReactNode } from 'react'
import {
  Route,
  tournamentPaymentSearch,
} from '@/routes/tournaments.$tournamentId.payment'

vi.mock('convex/react', () => ({
  useQuery: () => ({ tournament: { _id: 'event', format: 'standard' } }),
}))
vi.mock('@/components/shared/site-shell', () => ({
  SiteShell: ({ children }: { children: ReactNode }) => children,
  SiteShellBackLink: () => null,
}))
vi.mock(import('@/components/shared/payment-return'), async (original) => ({
  ...(await original()),
  PaymentReturnAuthGate: () => <div>Web account gate</div>,
}))

// TanStack merges validated keys into the raw search, including keys the
// default web validator does not consume.
const root = createRootRoute()
const route = createRoute({
  getParentRoute: () => root,
  path: '/payment',
  validateSearch: tournamentPaymentSearch,
})
const router = createRouter({
  routeTree: root.addChildren([route]),
  history: createMemoryHistory({ initialEntries: ['/payment'] }),
})

function page(search: Record<string, unknown>, code = 'ABC123') {
  vi.spyOn(Route, 'useParams').mockReturnValue({ tournamentId: code })
  vi.spyOn(Route, 'useSearch').mockReturnValue(
    router.matchRoutes('/payment', search).at(-1)!.search,
  )
  const Page = Route.options.component!
  const container = document.createElement('div')
  container.innerHTML = renderToStaticMarkup(<Page />)
  return container
}

const attempt = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
test.each([false, true])(
  'offers an explicit app return before web sign-in, cancelled=%s',
  (cancelled) => {
    const content = page({
      returnTo: 'app',
      attempt,
      cancelled,
      invite: 'private',
      session_id: 'session',
      next: 'https://elsewhere.test',
    })
    const link = content.querySelector('a')
    expect(link?.textContent).toBe('Return to the app')
    expect(link?.getAttribute('href')).toBe(
      `paperpairings://tournaments/ABC123/payment?attempt=${attempt}${cancelled ? '&cancelled=true' : ''}`,
    )
    expect(content.textContent).not.toContain('Web account gate')
  },
)
test('ordinary or malformed returns preserve the web account gate', () => {
  for (const content of [
    page({ session_id: 'cs_example' }),
    page({ attempt }),
    page({ returnTo: 'app', attempt: [attempt] }),
    page({ returnTo: 'https://elsewhere.test', attempt }),
    page({ returnTo: 'app', attempt }, 'ABC1234567'),
    page({ returnTo: 'app', attempt: 'not-an-attempt' }),
  ]) {
    expect(content.querySelector('a')).toBeNull()
    expect(content.textContent).toBe('Web account gate')
  }
})

test('default search retains only the existing session ID and adds no cancel flag', () => {
  const original = { session_id: 'cs_example' }
  expect(tournamentPaymentSearch(original)).toStrictEqual(original)
  expect(
    tournamentPaymentSearch({ ...original, cancelled: true }),
  ).toStrictEqual(original)
  expect(
    tournamentPaymentSearch({ returnTo: 'app', attempt }).cancelled,
  ).toBeUndefined()
})
