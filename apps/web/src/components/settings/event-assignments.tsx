import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation, usePaginatedQuery } from 'convex/react'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { SectionHeader } from '@/components/shared/section-header'
import { LoadMoreButton } from '@/components/shared/load-more-button'
import { Button } from '@/components/ui/button'
import { useBusyAction } from '@/hooks/use-busy-action'

export function EventAssignments() {
  const { results, status, loadMore } = usePaginatedQuery(
    api.tournaments.eventStaff.mine,
    {},
    { initialNumItems: 10 },
  )
  const issue = useMutation(api.tournaments.eventStaff.issueCode)
  const [code, setCode] = useState('')
  const { busy, run } = useBusyAction()
  return (
    <section data-sentry-block className="grid gap-3 text-sm">
      <SectionHeader
        title="Event staff"
        description="Share a one-use code with a trusted organizer to help at one tournament. They'll see your account name and player number. Codes last 15 minutes. Creating another replaces the previous code."
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="outline"
          disabled={busy}
          onClick={() =>
            void run(
              async () => setCode(await issue({})),
              'Could not create a staff code.',
            )
          }
        >
          {code ? 'Replace staff code' : 'Create staff code'}
        </Button>
        {code && (
          <output className="select-all font-mono tracking-wide">{code}</output>
        )}
      </div>
      <p className="text-muted-foreground">
        Open your assignment here after the organizer adds you. Confirmed
        players cannot staff their own tournament.
      </p>
      {results.map((row) => (
        <Link
          className="w-fit underline"
          key={row.link}
          to="/staff/$link"
          params={{ link: row.link }}
        >
          {row.name} · {row.role}
        </Link>
      ))}
      <LoadMoreButton
        status={status}
        onLoadMore={() => loadMore(10)}
        label="More assignments"
      />
    </section>
  )
}
