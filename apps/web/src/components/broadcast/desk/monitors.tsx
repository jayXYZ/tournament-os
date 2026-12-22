import { Maximize2 } from 'lucide-react'
import { BroadcastGraphicView } from '../graphic/broadcast-graphic'
import type { Graphic } from '../graphic/broadcast-graphic'
import type { Desk } from '../contracts'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import './monitor.css'

export function Matte({
  graphic,
  empty,
}: {
  graphic: Graphic
  empty?: string
}) {
  return (
    <div className="broadcast-matte">
      {graphic.kind === 'blank' ? (
        <span className="rounded bg-[#20232f] px-2 py-1 text-sm text-white">
          {empty}
        </span>
      ) : (
        <BroadcastGraphicView graphic={graphic} />
      )}
    </div>
  )
}

export function Monitor({
  value,
  live = false,
}: {
  value: Desk['preview']
  live?: boolean
}) {
  const { graphic, assignment, issue } = value
  const label = live ? 'On air' : 'Preview'
  const empty = live ? 'Output is clear' : 'Choose a graphic'
  const selected = graphic.kind !== 'blank'
  const description =
    graphic.kind === 'test'
      ? 'Test signal'
      : assignment
        ? 'Table ' +
          assignment.table +
          (graphic.kind === 'result'
            ? ' · Result'
            : assignment.trackable
              ? ''
              : ' · Play stopped')
        : 'Blank'
  return (
    <section aria-label={label} className="grid min-w-0 content-start gap-2">
      <div className="flex items-center gap-2">
        <h2 className="flex items-center gap-2 font-semibold">
          <span
            data-live={live}
            data-active={selected}
            className="broadcast-tally"
            aria-hidden
          />
          {label}
        </h2>
        <span className="text-sm text-muted-foreground">{description}</span>
        <Dialog>
          <DialogTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="ml-auto"
              disabled={!selected}
              aria-label={'Enlarge ' + label}
            >
              <Maximize2 aria-hidden />
            </Button>
          </DialogTrigger>
          <DialogContent data-sentry-block className="w-full sm:max-w-[1000px]">
            <DialogHeader className="mr-7">
              <DialogTitle>
                {label} · {description}
              </DialogTitle>
              <DialogDescription>
                {live
                  ? 'Server output. Check signal and video in OBS.'
                  : 'Only the production team sees this draft.'}
              </DialogDescription>
            </DialogHeader>
            <Matte graphic={graphic} empty={empty} />
          </DialogContent>
        </Dialog>
      </div>
      <Matte graphic={graphic} empty={issue ? 'Graphic withheld' : empty} />
      <p role="status" className="text-sm text-muted-foreground">
        {issue ??
          (live
            ? 'Server output · Verify the video in OBS.'
            : assignment?.official && graphic.kind === 'match'
              ? 'Tracking stopped. Preview the official result to continue.'
              : 'Private until you select Take.')}
      </p>
    </section>
  )
}
