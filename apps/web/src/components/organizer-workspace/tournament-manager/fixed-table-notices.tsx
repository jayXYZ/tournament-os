import { createContext, useContext, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'

type Notices = {
  report: (message: string | null) => void
  remind: (tag: string) => void
}

const Context = createContext<Notices | null>(null)
export const useFixedTableNotices = () => useContext(Context)

// Scope staff feedback to this mounted event. In particular, do not persist
// names or table requests in browser storage or global notifications.
export function FixedTableNotices({ children }: { children: ReactNode }) {
  const [conflict, report] = useState<string | null>(null)
  const [tags, setTags] = useState<Array<string>>([])
  const notices = useMemo<Notices>(
    () => ({
      report,
      remind: (tag) =>
        setTags((current) =>
          current.includes(tag) ? current : [...current, tag],
        ),
    }),
    [],
  )
  return (
    <Context.Provider value={notices}>
      {conflict ? (
        <div className="flex items-center justify-between gap-3 border-b bg-background px-4 py-2 text-sm">
          <p role="alert" className="text-red-11">
            Last pairing attempt failed. {conflict}
          </p>
          <Button type="button" variant="outline" onClick={() => report(null)}>
            Dismiss error
          </Button>
        </div>
      ) : null}
      {tags.length ? (
        <div className="flex items-center justify-between gap-3 border-b bg-background px-4 py-2 text-sm">
          <p role="status" className="max-h-32 overflow-y-auto">
            Fixed table requests changed for {tags.join(', ')}. If a change was
            for one matchup, restore the request in Registrations after release
            and before the next draw.
          </p>
          <Button type="button" variant="outline" onClick={() => setTags([])}>
            Dismiss reminder
          </Button>
        </div>
      ) : null}
      {children}
    </Context.Provider>
  )
}
