import { useState } from 'react'
import { Copy, MonitorCog, RotateCw } from 'lucide-react'
import { broadcast } from '../contracts'
import { Confirm } from '../confirm'
import { useCommand } from '../use-signal'
import { Matte } from './monitors'
import type { Signal } from '../use-signal'
import type { Desk, Target } from '../contracts'
import type { Station } from './station'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'

export function StartProduction({
  desk,
  tournamentId,
  signal,
}: {
  desk: Desk
  tournamentId: Target['tournamentId']
  signal: Signal
}) {
  const action = useCommand(signal)
  return (
    <div className="grid items-center gap-6 md:grid-cols-2">
      <div className="grid min-w-0 justify-items-start gap-4">
        <div className="grid gap-2">
          <h2 className="text-xl font-semibold">Cover a feature table</h2>
          <p className="text-sm text-muted-foreground">
            Add one browser source to OBS. Preview a table, check player
            permission and choose when to show the score. You can track play
            here or hand it to a Coverage helper.
          </p>
          <p className="text-sm">
            The source starts blank. Broadcast controls never submit official
            results.
          </p>
        </div>
        {desk.unavailable ? (
          <p role="status">{desk.unavailable}</p>
        ) : !desk.canConfigure ? (
          <p>Ask an owner or admin to enable the broadcast.</p>
        ) : (
          <Button
            size="lg"
            variant="brand"
            disabled={action.busy}
            onClick={() =>
              void action.run(broadcast.enable, {
                tournamentId,
                expected: desk.configuration,
              })
            }
          >
            Enable broadcast
          </Button>
        )}
        {action.error && (
          <p role="alert" className="text-sm text-red-a11">
            {action.error}
          </p>
        )}
      </div>
      <figure className="grid gap-2">
        <Matte graphic={{ kind: 'test' }} />
        <figcaption className="text-sm text-muted-foreground">
          Sample graphic · Transparent over your video
        </figcaption>
      </figure>
    </div>
  )
}

function SourceLink({ secret }: { secret: string }) {
  const [revealed, setRevealed] = useState(false)
  const [message, setMessage] = useState('')
  const url = () =>
    new URL('/build/obs/index.html#' + secret, window.location.origin).href
  async function copy() {
    try {
      await navigator.clipboard.writeText(url())
      setMessage('Source URL copied.')
    } catch {
      setMessage('Clipboard unavailable. Reveal and copy the URL manually.')
    }
  }
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-2">
        <Button
          className="focus-visible:outline-iris-11"
          onClick={() => void copy()}
        >
          <Copy aria-hidden />
          Copy OBS URL
        </Button>
        <Button variant="outline" onClick={() => setRevealed(!revealed)}>
          {revealed ? 'Hide URL' : 'Reveal URL'}
        </Button>
      </div>
      {revealed && (
        <Input
          readOnly
          autoComplete="off"
          aria-label="OBS source URL"
          value={url()}
          onFocus={(e) => e.target.select()}
        />
      )}
      {message && <p role="status">{message}</p>}
    </div>
  )
}

export function Setup({ station }: { station: Station }) {
  const { target, signal, desk, source } = station
  const change = useCommand(signal)
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <MonitorCog aria-hidden />
          OBS setup
        </Button>
      </DialogTrigger>
      <DialogContent data-sentry-block>
        <DialogHeader className="mr-7">
          <DialogTitle>OBS browser source</DialogTitle>
          <DialogDescription>
            Keep the URL private. Anyone with it can view the current graphic,
            including future matches on this source.
          </DialogDescription>
        </DialogHeader>
        <ol className="grid list-decimal gap-1 pl-5">
          <li>Add a Browser source at 1920 × 1080 or 1280 × 720.</li>
          <li>Paste the URL. Place the source above your camera.</li>
          <li>
            Set a local hide shortcut. Take the test signal, check OBS and
            Clear.
          </li>
        </ol>
        {open && <SourceLink secret={source.sourceKey} />}
        {desk.canConfigure && (
          <div className="flex flex-wrap gap-2 border-t pt-4">
            <Confirm
              title="Rotate the OBS URL?"
              action="Rotate URL"
              detail="The old address stops working. The replacement starts blank. Update OBS before taking another graphic."
              disabled={change.busy}
              onConfirm={() => void change.run(broadcast.rotateSource, target)}
            >
              <Button variant="outline" disabled={change.busy}>
                <RotateCw aria-hidden />
                Rotate URL
              </Button>
            </Confirm>
            <Confirm
              title="Disable broadcast?"
              action="Disable"
              detail="Hide the source in OBS first. This expires the URL and ends control. A new production will require fresh player permission."
              disabled={change.busy}
              onConfirm={() => void change.run(broadcast.disable, target)}
            >
              <Button
                variant="destructive"
                className="focus-visible:outline-red-11"
                disabled={change.busy}
              >
                Disable broadcast
              </Button>
            </Confirm>
          </div>
        )}
        {change.error && (
          <p role="alert" className="text-red-a11">
            {change.error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}
