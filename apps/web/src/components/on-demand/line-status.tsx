import { lineCount, lineRules, placeInLine } from '@paper-pairings/core'
import type { Line } from '@paper-pairings/core'

// How close the line is to its next session, and the viewer's place in it.
export function LineStatus({ line }: { line: Line }) {
  return (
    <section
      aria-label="The line"
      className="flex flex-col gap-1 rounded-lg border bg-card p-4"
    >
      <p className="text-lg font-semibold tabular-nums" role="status">
        {lineCount(line)}
      </p>
      {line.place !== null && (
        <p className="text-sm font-medium">{placeInLine(line.place)}</p>
      )}
      <p className="text-sm text-muted-foreground">
        {lineRules(line, 'Keep this page open so you don’t miss it.')}
      </p>
    </section>
  )
}
