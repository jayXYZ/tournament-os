import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import { ConventionAdminView } from './convention-admin-view'
import { TournamentAdminView } from './tournament-admin-view'

const mocks = vi.hoisted(() => ({ organization: vi.fn(), pages: vi.fn() }))
vi.mock('./organization-context', () => ({
  useOrganization: mocks.organization,
}))
vi.mock('@paper-pairings/core', () => ({ useEventPages: mocks.pages }))
vi.mock('./create-convention-dialog', () => ({
  CreateConventionDialog: () => null,
}))
vi.mock('./create-tournament-dialog', () => ({
  CreateTournamentDialog: () => null,
}))

test('organizer lists wait for membership before using a stored organization', () => {
  mocks.pages.mockReturnValue({ results: [], status: 'LoadingFirstPage' })
  for (const view of [
    <TournamentAdminView
      key="tournaments"
      search={{}}
      onSearchChange={vi.fn()}
    />,
    <ConventionAdminView key="conventions" />,
  ]) {
    mocks.organization.mockReturnValue({
      selectedOrganizationId: 'stored',
      selectedOrganization: null,
      organizations: undefined,
    })
    expect(renderToStaticMarkup(view)).toContain('data-slot="skeleton"')
    mocks.organization.mockReturnValue({
      selectedOrganizationId: null,
      selectedOrganization: null,
      organizations: [],
    })
    expect(renderToStaticMarkup(view)).toContain(
      'Create or select an organization',
    )
  }
  for (const [, args] of mocks.pages.mock.calls) expect(args).toBe('skip')
})
