import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import { ConventionManagerSubnav } from './convention-manager-subnav'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { WorkspaceSubnavItem } from '@/components/shared/workspace-subnav'

vi.mock('convex/react', () => ({
  useQuery: (_: unknown, args: unknown) =>
    args === 'skip' ? undefined : { count: 2, capped: false },
}))
vi.mock('@/components/shared/workspace-subnav', () => ({
  WorkspaceSubnav: ({ items }: { items: Array<WorkspaceSubnavItem> }) =>
    items.map((item) => item.notification?.label),
}))

test.each([
  ['setup', ''],
  ['registration', '2 badge requests awaiting review'],
  ['completed', ''],
  ['cancelled', ''],
] as const)(
  'badge requests are counted only while they can be decided (%s)',
  (lifecycle, label) => {
    expect(
      renderToStaticMarkup(
        <ConventionManagerSubnav
          publicCode="CON123"
          conventionId={'con' as Id<'conventions'>}
          lifecycle={lifecycle}
        />,
      ),
    ).toBe(label)
  },
)
