import { Suspense, lazy, useId, useState } from 'react'
import { useMutation } from 'convex/react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { FormEvent } from 'react'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import { SectionHeader } from '@/components/shared/section-header'
import { Button } from '@/components/ui/button'
import { FieldGroup } from '@/components/ui/field'
import { Spinner } from '@/components/ui/spinner'
import { useBusyAction } from '@/hooks/use-busy-action'

// TipTap/ProseMirror dwarf everything else on the settings route, so the
// editor loads as its own chunk only when this card actually renders.
const MarkdownEditor = lazy(() =>
  import('@/components/ui/markdown-editor').then((module) => ({
    default: module.MarkdownEditor,
  })),
)

export function EventDetailsCard({
  tournament,
}: {
  tournament: Doc<'tournaments'>
}) {
  const updateTournamentDetails = useMutation(
    api.tournaments.lifecycle.updateTournamentDetails,
  )

  const titleId = useId()
  const [details, setDetails] = useState(tournament.detailsMarkdown ?? '')
  const { busy, run } = useBusyAction()

  // Details stay editable after the event starts (prize and logistics info
  // legitimately changes mid-event); only cancelled events are read-only.
  const disabled = tournament.lifecycle === 'cancelled' || busy

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    await run(async () => {
      await updateTournamentDetails({
        tournamentId: tournament._id,
        detailsMarkdown: details,
      })
      toast.success('Event details saved.')
    }, 'Could not save event details.')
  }

  return (
    <section className="flex flex-col gap-4">
      <SectionHeader
        title={<span id={titleId}>Event details</span>}
        description="Description, prizes, and logistics shown on the public event page. Editable at any time, even after the event starts."
      />
      <div>
        <form onSubmit={handleSubmit}>
          <FieldGroup>
            <Suspense
              // Mirrors the editor container (toolbar + min-h-40 content) so
              // the card doesn't shift when the chunk arrives.
              fallback={
                <div className="min-h-50 rounded-md border border-input bg-input/20 dark:bg-input/30" />
              }
            >
              <MarkdownEditor
                labelledBy={titleId}
                value={tournament.detailsMarkdown ?? ''}
                onChange={setDetails}
                disabled={disabled}
                placeholder="Tell players what to expect: schedule, prizes, entry requirements, venue details…"
              />
            </Suspense>
            <div className="flex justify-end">
              <Button type="submit" disabled={disabled}>
                {busy ? <Spinner data-icon="inline-start" /> : null}
                Save details
              </Button>
            </div>
          </FieldGroup>
        </form>
      </div>
    </section>
  )
}
