import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { expect, test } from 'vitest'
import { Route } from '@/routes/admin.tournaments.$tournamentId.registrations'

// Go through the router: it merges the validated keys into the raw search, so
// calling validateSearch alone would not show an unknown filter getting past.
const root = createRootRoute()
const page = createRoute({
  getParentRoute: () => root,
  path: '/registrations',
  validateSearch: Route.options.validateSearch,
})
const router = createRouter({
  routeTree: root.addChildren([page]),
  history: createMemoryHistory({ initialEntries: ['/registrations'] }),
})
const filterFor = (search: Record<string, unknown>) =>
  router.matchRoutes('/registrations', search).at(-1)!.search

test('the registrations URL accepts known filters and ignores anything else', () => {
  expect(filterFor({ status: 'waitlisted' })).toEqual({ status: 'waitlisted' })
  for (const status of [undefined, 'bogus', 'toString', 1])
    expect(filterFor({ status })).toEqual({ status: undefined })
})
