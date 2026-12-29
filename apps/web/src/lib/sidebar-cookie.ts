// The sidebar's `setOpen` records the last toggle in this cookie. The provider
// never reads it: the first render must match on the server and the client, so
// the route that mounts the sidebar reads the cookie in its loader (see
// `readSidebarCookie`) and passes the answer as `defaultOpen`. That loader is
// in the entry bundle, so this file stays separate from the sidebar component.
export const SIDEBAR_COOKIE_NAME = 'sidebar_state'

// The last toggled state, as `setOpen` wrote it, from a raw cookie header
// value. Undefined when no toggle has happened yet, so `defaultOpen` still
// decides the first paint.
export function readSidebarCookie(
  value: string | undefined,
): boolean | undefined {
  return value === 'true' ? true : value === 'false' ? false : undefined
}
