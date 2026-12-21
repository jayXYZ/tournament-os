import { expect, test, vi } from 'vitest'
import { Route } from '../routes/__root'

const auth = vi.hoisted(() => vi.fn())
vi.mock('@clerk/tanstack-react-start/server', () => ({ auth }))
// Run the server handler in process without TanStack's RPC transform.
vi.mock('@tanstack/react-start', () => ({
  createServerFn: () => ({ handler: (fn: unknown) => fn }),
}))

test.each([
  { userId: null, aud: undefined, token: null },
  { userId: 'one', aud: 'convex', token: 'session' },
  { userId: 'two', aud: ['other', 'convex'], token: 'session' },
  { userId: 'three', aud: 'other', token: 'template' },
])(
  'SSR chooses the Clerk token for $userId',
  async ({ userId, aud, token }) => {
    const getToken = vi.fn((options: { template?: string }) =>
      Promise.resolve(options.template === 'convex' ? 'template' : 'session'),
    )
    auth.mockResolvedValue({
      userId,
      sessionClaims: userId ? { aud } : null,
      getToken,
    })
    const setAuth = vi.fn()
    const beforeLoad = Route.options.beforeLoad!
    const result = await beforeLoad({
      cause: 'enter',
      location: { pathname: '/' },
      matches: [{ context: {} }],
      context: { convexQueryClient: { serverHttpClient: { setAuth } } },
    } as unknown as Parameters<typeof beforeLoad>[0])
    expect(result).toEqual({ userId, authPathname: '/' })
    if (token) expect(setAuth).toHaveBeenCalledExactlyOnceWith(token)
    else {
      expect(getToken).not.toHaveBeenCalled()
      expect(setAuth).not.toHaveBeenCalled()
    }
  },
)
