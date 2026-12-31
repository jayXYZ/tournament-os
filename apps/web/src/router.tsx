import { useEffect } from 'react'
import { createRouter } from '@tanstack/react-router'
import { ConvexProvider, ConvexReactClient } from 'convex/react'
import * as Sentry from '@sentry/tanstackstart-react'
import { userErrorMessage } from '@paper-pairings/core'
import { routeTree } from './routeTree.gen'
import type { ErrorComponentProps } from '@tanstack/react-router'

function DefaultErrorComponent({ error }: ErrorComponentProps) {
  useEffect(() => {
    Sentry.captureException(error)
  }, [error])

  // A refusal a query threw for the viewer (the backend's userError, e.g.
  // "Not registered for this tournament" once a registration is cancelled
  // under an open player view) survives production redaction as ConvexError
  // data; it is shown as written instead of the generic line.
  const refusal = userErrorMessage(error)
  if (refusal !== null) {
    return <p>{refusal}</p>
  }
  return (import.meta as any).env.DEV ? (
    <pre>{error instanceof Error ? error.stack : String(error)}</pre>
  ) : (
    <p>Something went wrong. Please try again.</p>
  )
}

export function getRouter() {
  const CONVEX_URL = import.meta.env.VITE_CONVEX_URL
  if (!CONVEX_URL) {
    throw new Error('missing VITE_CONVEX_URL envar')
  }
  const convex = new ConvexReactClient(CONVEX_URL, {
    unsavedChangesWarning: false,
  })

  const router = createRouter({
    routeTree,
    defaultPreload: 'intent',
    scrollRestoration: true,
    // Navigating reruns a loader even right after its link was preloaded.
    defaultPreloadStaleTime: 0,
    defaultErrorComponent: DefaultErrorComponent,
    defaultNotFoundComponent: () => <p>not found</p>,
    context: { convexClient: convex },
    Wrap: ({ children }) => (
      <ConvexProvider client={convex}>{children}</ConvexProvider>
    ),
  })

  if (!router.isServer) {
    Sentry.addIntegration(
      // Sentry 10 did not trace pages restored by the back button.
      Sentry.tanstackRouterBrowserTracingIntegration(router, {
        instrumentBfcacheRestore: false,
      }),
    )
  }

  return router
}
