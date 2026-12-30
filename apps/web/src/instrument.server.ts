import * as Sentry from '@sentry/tanstackstart-react'

import { inviteCodeRedaction } from './lib/redact-invite-codes'
import { dataCollection } from './lib/sentry-data-collection'

// No-ops when VITE_SENTRY_DSN is unset (local dev without monitoring).
// VITE_* vars are inlined into the server bundle at build time, so the DSN
// must be present in the build environment (same as VITE_CONVEX_URL).
const dsn = import.meta.env.VITE_SENTRY_DSN

if (dsn) {
  Sentry.init({
    dsn,
    environment: import.meta.env.MODE,
    tracesSampleRate: 1.0,
    dataCollection,
    // Sentry 10's default. Messages carry no stack.
    attachStacktrace: false,
    // Streamed spans are sent before the response status is known. Static
    // traces leave out redirects, 401s, 403s and 404s, as Sentry 10 did.
    traceLifecycle: 'static',
    ...inviteCodeRedaction,
  })
}
