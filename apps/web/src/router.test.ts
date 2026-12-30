// @vitest-environment jsdom
import { createRootRoute } from '@tanstack/react-router'
import { tanstackRouterBrowserTracingIntegration } from '@sentry/tanstackstart-react'
import { afterEach, expect, test, vi } from 'vitest'
import { getRouter } from './router'

vi.mock('@sentry/tanstackstart-react', () => ({
  addIntegration: vi.fn(),
  tanstackRouterBrowserTracingIntegration: vi.fn(),
}))
vi.mock('./routeTree.gen', () => ({ routeTree: createRootRoute() }))

afterEach(() => vi.unstubAllEnvs())

test('pages restored by the back button are not traced', () => {
  vi.stubEnv('VITE_CONVEX_URL', 'http://127.0.0.1:3210')
  getRouter()
  expect(tanstackRouterBrowserTracingIntegration).toHaveBeenCalledWith(
    expect.anything(),
    { instrumentBfcacheRestore: false },
  )
})
