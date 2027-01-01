// Sentry must initialize before the request handler is created.
import './instrument.server'

import { clerkFrontendApiProxy, matchProxyPath } from '@clerk/backend/proxy'
import { wrapFetchWithSentry } from '@sentry/tanstackstart-react'
import handler, { createServerEntry } from '@tanstack/react-start/server-entry'

export default createServerEntry(
  wrapFetchWithSentry({
    fetch(request: Request) {
      // A production Clerk instance on a *.vercel.app domain can't have its own
      // clerk.* DNS record, so Clerk's SDK loads its script and calls its API
      // through /__clerk on this origin. Convex reads the token signing keys
      // from there too. Clerk's TanStack SDK doesn't serve that path.
      if (matchProxyPath(request)) {
        // The proxy forwards every header. Vercel's token isn't Clerk's to see,
        // and Clerk would trust CF-Connecting-IP over the address Vercel sets,
        // letting callers fake their IP to get around its rate limits.
        request.headers.delete('x-vercel-oidc-token')
        request.headers.delete('cf-connecting-ip')
        return clerkFrontendApiProxy(request, {
          publishableKey: import.meta.env.VITE_CLERK_PUBLISHABLE_KEY,
          secretKey: process.env.CLERK_SECRET_KEY,
        })
      }
      return handler.fetch(request)
    },
  }),
)
