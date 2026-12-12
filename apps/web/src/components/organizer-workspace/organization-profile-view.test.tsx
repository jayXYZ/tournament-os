// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { getFunctionName } from 'convex/server'
import { expect, test, vi } from 'vitest'
import { OrganizationProfileView } from './organization-profile-view'

import type { FunctionReference } from 'convex/server'
import type { ReactNode } from 'react'

const workspace = vi.hoisted(() => ({
  organizationId: 'organization-a',
  blocker: null as 'convention' | 'tournament' | null,
}))

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    params,
    children,
  }: {
    to: string
    params: Record<string, string>
    children: ReactNode
  }) => (
    <a href={to.replace(/\$(\w+)/, (_, key: string) => params[key])}>
      {children}
    </a>
  ),
}))

vi.mock('./organization-context', () => ({
  useOrganization: () => ({
    selectedOrganizationId: workspace.organizationId,
    selectedOrganization: {
      organization: {
        _id: workspace.organizationId,
        name: workspace.organizationId,
        profileImageUrl: null,
      },
      membership: { role: 'owner' },
    },
    clearSelectedOrganization: vi.fn(),
  }),
}))

vi.mock('convex/react', () => ({
  useAction: () => vi.fn(),
  useMutation: () => vi.fn(),
  useQuery: (query: FunctionReference<'query'>) => {
    const name = getFunctionName(query)
    if (name === 'organizations:getArchiveBlocker') {
      return (
        workspace.blocker && {
          kind: workspace.blocker,
          publicCode: '7K3M9Q',
          name: 'Winter Cup',
          message: 'Payments must settle.',
        }
      )
    }
    if (name === 'payments/connect:getOrganizationPaymentSettings') {
      return { canManage: true, stripeConfigured: true, connection: null }
    }
    throw new Error(`Unexpected query ${name}`)
  },
}))

test('switching organizations requires a fresh US acknowledgement', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  workspace.organizationId = 'organization-a'
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)

  function checkbox() {
    const element =
      container.querySelector<HTMLButtonElement>('[role="checkbox"]')
    if (!element) throw new Error('US acknowledgement checkbox not found')
    return element
  }

  function connectButton() {
    const element = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'Connect Stripe',
    )
    if (!element) throw new Error('Connect Stripe button not found')
    return element
  }

  try {
    await act(() => root.render(<OrganizationProfileView />))
    expect(checkbox().getAttribute('aria-checked')).toBe('false')
    expect(connectButton().disabled).toBe(true)

    await act(() => checkbox().click())
    expect(connectButton().disabled).toBe(false)

    // A normal rerender in the same organization preserves the confirmation.
    await act(() => root.render(<OrganizationProfileView />))
    expect(checkbox().getAttribute('aria-checked')).toBe('true')
    expect(connectButton().disabled).toBe(false)

    workspace.organizationId = 'organization-b'
    await act(() => root.render(<OrganizationProfileView />))
    expect(checkbox().getAttribute('aria-checked')).toBe('false')
    expect(connectButton().disabled).toBe(true)

    await act(() => checkbox().click())
    expect(connectButton().disabled).toBe(false)

    workspace.organizationId = 'organization-a'
    await act(() => root.render(<OrganizationProfileView />))
    expect(checkbox().getAttribute('aria-checked')).toBe('false')
    expect(connectButton().disabled).toBe(true)
  } finally {
    await act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  }
})

test.each(['convention', 'tournament'] as const)(
  'archive links to the blocking %s by public code',
  async (kind) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    workspace.blocker = kind
    const container = document.createElement('div')
    const root = createRoot(container)
    try {
      await act(() => root.render(<OrganizationProfileView />))
      expect(container.textContent).toContain('Payments must settle.')
      const link = container.querySelector(
        `a[href="/admin/${kind}s/7K3M9Q/settings"]`,
      )
      expect(link?.textContent).toBe('Open Winter Cup settings')
      workspace.blocker = null
      await act(() => root.render(<OrganizationProfileView />))
      expect(container.textContent).not.toContain('Open Winter Cup settings')
    } finally {
      workspace.blocker = null
      await act(() => root.unmount())
      vi.unstubAllGlobals()
    }
  },
)
