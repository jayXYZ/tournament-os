import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import server from './server'

const { appFetch } = vi.hoisted(() => ({
  appFetch: vi.fn(() => new Response('app')),
}))
vi.mock('./instrument.server', () => ({}))
vi.mock('@sentry/tanstackstart-react', () => ({
  wrapFetchWithSentry: (entry: unknown) => entry,
}))
vi.mock('@tanstack/react-start/server-entry', () => ({
  default: { fetch: appFetch },
  createServerEntry: (entry: unknown) => entry,
}))

const clerkFetch = vi.fn(
  (_url: string, _init: RequestInit) => new Response('clerk'),
)

beforeEach(() => {
  appFetch.mockClear()
  clerkFetch.mockClear()
  vi.stubGlobal('fetch', clerkFetch)
  vi.stubEnv(
    'VITE_CLERK_PUBLISHABLE_KEY',
    `pk_live_${btoa('clerk.example.vercel.app$')}`,
  )
  vi.stubEnv('CLERK_SECRET_KEY', 'sk_live_test')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

test('requests under /__clerk go to Clerk, not the app', async () => {
  const response = await server.fetch(
    new Request('https://example.vercel.app/__clerk/v1/client?a=1'),
  )

  expect(await response.text()).toBe('clerk')
  expect(appFetch).not.toHaveBeenCalled()
  const [url, init] = clerkFetch.mock.calls[0]
  expect(url).toBe('https://frontend-api.clerk.dev/v1/client?a=1')
  const headers = new Headers(init.headers)
  expect(headers.get('Clerk-Proxy-Url')).toBe(
    'https://example.vercel.app/__clerk',
  )
  expect(headers.get('Clerk-Secret-Key')).toBe('sk_live_test')
})

test("Clerk's script loads through the version redirect", async () => {
  clerkFetch.mockReturnValueOnce(
    new Response(null, {
      status: 307,
      headers: {
        Location: '/npm/@clerk/clerk-js@6.50.6/dist/clerk.browser.js',
      },
    }),
  )

  const response = await server.fetch(
    new Request(
      'https://example.vercel.app/__clerk/npm/@clerk/clerk-js@6/dist/clerk.browser.js',
    ),
  )

  expect(response.status).toBe(307)
  expect(response.headers.get('Location')).toBe(
    'https://example.vercel.app/__clerk/npm/@clerk/clerk-js@6.50.6/dist/clerk.browser.js',
  )
})

test("a sign-in reaches Clerk with the visitor's real IP and no Vercel token", async () => {
  await server.fetch(
    new Request('https://example.vercel.app/__clerk/v1/client/sign_ins', {
      method: 'POST',
      body: 'strategy=oauth_google',
      headers: {
        'CF-Connecting-IP': '203.0.113.9',
        'X-Real-IP': '198.51.100.7',
        'X-Vercel-OIDC-Token': 'vercel-token',
      },
    }),
  )

  const [, init] = clerkFetch.mock.calls[0]
  expect(init.method).toBe('POST')
  expect(await new Response(init.body).text()).toBe('strategy=oauth_google')
  const headers = new Headers(init.headers)
  expect(headers.get('X-Forwarded-For')).toBe('198.51.100.7')
  expect(headers.has('CF-Connecting-IP')).toBe(false)
  expect(headers.has('X-Vercel-OIDC-Token')).toBe(false)
})

test.each(['/', '/sign-in', '/__clerkish'])(
  '%s is served by the app',
  async (path) => {
    const response = await server.fetch(
      new Request(`https://example.vercel.app${path}`),
    )

    expect(await response.text()).toBe('app')
    expect(clerkFetch).not.toHaveBeenCalled()
  },
)
