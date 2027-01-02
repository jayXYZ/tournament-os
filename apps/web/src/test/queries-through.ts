import type { FunctionReference } from 'convex/server'

// A convex/react `useQueries` for a mock that already answers `useQuery`.
export function queriesThrough(
  useQuery: (query: FunctionReference<'query'>, args: unknown) => unknown,
) {
  return (
    queries: Record<
      string,
      { query: FunctionReference<'query'>; args: unknown }
    >,
  ) =>
    Object.fromEntries(
      Object.entries(queries).map(([key, { query, args }]) => [
        key,
        useQuery(query, args),
      ]),
    )
}
