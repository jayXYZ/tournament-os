import { expect, test } from 'vitest'
import { landingPage } from './landing-page'

test.each([
  ['standard', 'setup', 'settings'],
  ['standard', 'upcoming', 'registrations'],
  ['standard', 'in_progress', 'pairings'],
  ['standard', 'completed', 'standings'],
  ['standard', 'cancelled', 'registrations'],
  ['registration only', 'setup', 'settings'],
  ['registration only', 'upcoming', 'registrations'],
  ['registration only', 'completed', 'registrations'],
] as const)('a %s event in %s opens on %s', (format, lifecycle, page) => {
  expect(landingPage({ format, lifecycle })).toBe(
    `/admin/tournaments/$tournamentId/${page}`,
  )
})
