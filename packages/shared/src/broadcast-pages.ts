// Overlays with more rows than fit on screen turn their own pages. The page
// comes from the time, so every copy of an overlay shows the same one, a
// refresh does not start over, and the desk can say which page is up.

// All timed pages are sent at once, so an overlay keeps turning them offline.
export const MAX_TIMED_PAGES = 8;
export const MIN_PAGE_SECONDS = 5;
export const MAX_PAGE_SECONDS = 120;

/** The page to show, counted from 0. */
export function timedPage(
  { seconds, startedAt }: { seconds: number; startedAt: number },
  pageCount: number,
  now: number,
) {
  // A computer whose clock runs behind the server's starts on the first page.
  const turns = Math.max(0, Math.floor((now - startedAt) / (seconds * 1000)));
  return turns % pageCount;
}
