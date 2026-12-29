import * as Sentry from '@sentry/tanstackstart-react'

import { clientBreadcrumb } from './lib/client-breadcrumb'
import { rememberInvitation } from './lib/personal-invitation'
import { dataCollection } from './lib/sentry-data-collection'

rememberInvitation()

// No-ops when VITE_SENTRY_DSN is unset (local dev without monitoring).
const dsn = import.meta.env.VITE_SENTRY_DSN

if (dsn) {
  Sentry.init({
    dsn,
    environment: import.meta.env.MODE,
    tracesSampleRate: 1.0,
    dataCollection,
    // Sentry 10's default. A stack for a thrown string can hold full URLs.
    attachStacktrace: false,
    // Streaming also reports requests and layout shifts after page load. Those
    // can carry session IDs and player names.
    traceLifecycle: 'static',
    // With any static callback, Sentry leaves the page URL off interaction
    // reports. Those can also name a control.
    beforeSendSpan: Sentry.withStaticSpan((span) => span),
    beforeBreadcrumb: clientBreadcrumb,
  })
}
