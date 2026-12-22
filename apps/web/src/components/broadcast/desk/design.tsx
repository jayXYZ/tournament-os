import { useId } from 'react'
import { ArrowLeftRight } from 'lucide-react'
import { seatLabel } from '../contracts'
import { Option, Permissions } from './permissions'
import { ResultSummary } from './picker'
import { approved, design, stage } from './station'
import type { Station } from './station'
import type { Assignment } from '../contracts'
import { Button } from '@/components/ui/button'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Label } from '@/components/ui/label'

const palettes = ['mint', 'sunset', 'mono'] as const

function Appearance({ station, row }: { station: Station; row: Assignment }) {
  const id = useId()
  const { desk, action } = station
  const suggestion =
    desk.control?.assignmentId === row.assignmentId
      ? desk.control.proposedLeft
      : undefined
  const proposed =
    desk.program.choice.kind === 'match' &&
    desk.program.choice.assignmentId === row.assignmentId &&
    desk.program.choice.cameraLeft === suggestion
      ? undefined
      : suggestion
  const choice = design(desk, row)
  const { cameraLeft } = choice
  const other = cameraLeft === row.seatA ? row.seatB : row.seatA
  const update = (values: Partial<Assignment['presentation']>) =>
    stage(station, { ...choice, ...values })
  return (
    <section
      aria-label="Graphic settings"
      className="grid min-w-0 gap-3 border-t pt-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 text-sm wrap-anywhere">
          <p className="text-muted-foreground">Camera left in Preview</p>
          <p className="font-medium">{seatLabel(row, cameraLeft)}</p>
        </div>
        <Button
          variant="outline"
          disabled={action.busy}
          onClick={() => update({ cameraLeft: other })}
        >
          <ArrowLeftRight aria-hidden />
          Swap sides
        </Button>
      </div>
      {proposed && (
        <div className="grid justify-items-start gap-2 rounded-lg bg-iris-a3 p-3 text-sm wrap-anywhere">
          <p>Operator suggests {seatLabel(row, proposed)} on the left.</p>
          {proposed !== cameraLeft ? (
            <Button
              variant="outline"
              disabled={action.busy}
              onClick={() => update({ cameraLeft: proposed })}
            >
              Use in Preview
            </Button>
          ) : (
            <p>Matches Preview. Take to confirm.</p>
          )}
        </div>
      )}
      <div className="grid gap-2">
        <h3 id={id} className="text-sm font-medium">
          Colors
        </h3>
        <RadioGroup
          className="flex flex-wrap gap-x-6 gap-y-2"
          aria-labelledby={id}
          value={choice.palette}
          disabled={action.busy}
          onValueChange={(value) => {
            const palette = palettes.find((p) => p === value)
            if (palette) update({ palette })
          }}
        >
          {palettes.map((p) => (
            <Label
              key={p}
              className="flex min-h-7 items-center gap-2 capitalize"
              htmlFor={id + p}
            >
              <RadioGroupItem id={id + p} value={p} />
              {p}
            </Label>
          ))}
        </RadioGroup>
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1">
        {row.permissionA.showName && (
          <Option
            label="Display A’s name"
            disabled={action.busy}
            checked={choice.nameA}
            onChange={(nameA) => update({ nameA })}
          />
        )}
        {row.permissionB.showName && (
          <Option
            label="Display B’s name"
            disabled={action.busy}
            checked={choice.nameB}
            onChange={(nameB) => update({ nameB })}
          />
        )}
        {desk.logoId && (
          <Option
            label="Organization logo"
            checked={!!choice.logoId}
            disabled={action.busy}
            onChange={(show) =>
              update({ logoId: show ? desk.logoId : undefined })
            }
          />
        )}
      </div>
    </section>
  )
}

export function TableInfo({
  station,
  row,
  preview = false,
}: {
  station: Station
  row: Assignment
  preview?: boolean
}) {
  const { desk, action } = station
  const resultReady =
    preview &&
    desk.preview.choice.kind === 'result' &&
    row.official?.resultRevisionId === desk.preview.choice.resultRevisionId
  const needsResult = !!row.official && !resultReady
  return (
    <section className="grid min-w-0 content-start gap-4">
      <div className="grid min-w-0 gap-1">
        <h2 className="font-semibold wrap-anywhere">
          {row.round} · Table {row.table}
        </h2>
        <ResultSummary row={row} />
        {(needsResult || (!preview && row.trackable && approved(row))) && (
          <Button
            className="mt-1 w-fit"
            variant="secondary"
            disabled={action.busy}
            onClick={() => stage(station, design(desk, row))}
          >
            {needsResult ? 'Preview result' : 'Return to Preview'}
          </Button>
        )}
      </div>
      <div className="grid gap-2">
        <h3 className="text-sm font-semibold">Player permission</h3>
        <p className="text-sm text-muted-foreground">
          {preview
            ? 'Check each choice with the player. Changes save immediately.'
            : 'Return to Preview to grant permission.'}{' '}
          Unchecking a box clears this table from air and ends its control.
        </p>
        <Permissions station={station} row={row} withdrawOnly={!preview} />
      </div>
      {preview &&
        !needsResult &&
        approved(row) &&
        (row.trackable || resultReady) && (
          <Appearance station={station} row={row} />
        )}
    </section>
  )
}
