import { useMemo, useRef } from 'react'
import { useQueries } from 'convex/react'
import { getFunctionName } from 'convex/server'
import type {
  FunctionArgs,
  FunctionReference,
  FunctionReturnType,
} from 'convex/server'

// Subscribes to one query in parts, so a change to one part re-reads and
// re-sends only that part. Every part comes from the same moment. Nothing is
// returned until they have all loaded. After that the last full answer holds
// while a part is added, as long as `scope` still names the same thing.
export function useQueryParts<TQuery extends FunctionReference<'query'>>(
  query: TQuery,
  parts: Array<FunctionArgs<TQuery>>,
  scope: string,
): Array<FunctionReturnType<TQuery>> | undefined {
  const key = JSON.stringify([getFunctionName(query), parts])
  const results = useQueries(
    useMemo(
      () =>
        Object.fromEntries(
          parts.map((args, index) => [`part${index}`, { query, args }]),
        ),
      // Equal arguments must not resubscribe.
      [key],
    ),
  )
  const complete = useMemo(() => {
    const values: Array<FunctionReturnType<TQuery>> = []
    for (let index = 0; index < parts.length; index++) {
      const value = results[`part${index}`]
      if (value instanceof Error) throw value
      if (value === undefined) return undefined
      values.push(value)
    }
    return values
  }, [results, parts.length])

  const held = useRef({ scope, complete })
  if (complete !== undefined || held.current.scope !== scope)
    held.current = { scope, complete }
  return held.current.complete
}
