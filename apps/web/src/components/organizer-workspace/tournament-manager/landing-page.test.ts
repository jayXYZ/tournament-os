import { expect, test } from 'vitest'
import { landingPage } from './landing-page'

test.each([
  ['standard', 'setup', undefined, 'settings'],
  ['standard', 'registration', undefined, 'registrations'],
  ['draft', 'registration', true, 'pairings'],
  ['standard', 'in_progress', undefined, 'pairings'],
  ['standard', 'completed', undefined, 'standings'],
  ['standard', 'cancelled', undefined, 'registrations'],
  ['registration only', 'setup', undefined, 'settings'],
  ['registration only', 'registration', undefined, 'registrations'],
  ['registration only', 'completed', undefined, 'registrations'],
] as const)(
  'a %s event in %s (draft started: %s) opens on %s',
  (format, lifecycle, draftStarted, page) => {
    expect(landingPage({ format, lifecycle, draftStarted })).toBe(
      `/admin/tournaments/$tournamentId/${page}`,
    )
  },
)
