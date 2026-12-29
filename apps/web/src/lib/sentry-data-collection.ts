import type { init } from '@sentry/tanstackstart-react'

type SentryOptions = NonNullable<Parameters<typeof init>[0]>

// Sentry 11 collects client IPs, bodies and more unless told otherwise.
// Queries can carry emails, and a fragment can carry an invitation reference.
export const dataCollection: SentryOptions['dataCollection'] = {
  userInfo: false,
  cookies: false,
  // Sentry's v10 filter for client addresses, plus the previous page's URL.
  httpHeaders: {
    deny: ['forwarded', '-ip', 'remote-', 'via', '-user', 'referer'],
  },
  httpBodies: [],
  // False also drops URL fragments.
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
}
