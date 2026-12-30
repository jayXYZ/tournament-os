import type { ExhaustiveDataCollection } from '@sentry/tanstackstart-react'

// Sentry 11 collects client IPs, bodies and more unless told otherwise.
// Queries can carry emails, and a fragment can carry an invitation reference.
// The type fails the build when an upgrade adds a category to decide on.
export const dataCollection = {
  userInfo: false,
  cookies: false,
  // Sentry's v10 filter for client addresses, plus Vercel's x-vercel-proxied-for
  // and the previous page's URL.
  httpHeaders: {
    deny: [
      'forwarded',
      '-ip',
      'remote-',
      'via',
      '-user',
      'proxied-for',
      'referer',
    ],
  },
  httpBodies: [],
  // False also drops URL fragments.
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  // Lines of our own source code around each stack frame.
  frameContextLines: 5,
} satisfies ExhaustiveDataCollection
