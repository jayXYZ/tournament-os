// Sentry copies the page URL into every report, and an output code is the only
// thing guarding live data.
export function withoutCodes<T>(event: T): T {
  return JSON.parse(
    JSON.stringify(event).replace(
      /(\/o\/(?:match|timer)\/|(?:%2F)o(?:%2F)(?:match|timer)(?:%2F)|output:1:(?:match|timer):|\\?"code\\?":\\?")[0-9A-Z]+/gi,
      "$1[redacted]",
    ),
  ) as T;
}

const dsn = import.meta.env.VITE_SENTRY_DSN;
const sentry = dsn
  ? import("@sentry/browser").then((module) => {
      module.init({
        dsn,
        environment: import.meta.env.MODE,
        beforeSend: withoutCodes,
        beforeBreadcrumb: withoutCodes,
      });
      return module;
    })
  : null;

const reported = new Set<string>();

// Never shown on stream. A failure that repeats is sent once per page load.
export function reportError(error: unknown) {
  const message = String(error);
  if (reported.has(message)) return;
  reported.add(message);
  console.error(withoutCodes({ message }).message);
  void sentry?.then((module) => module.captureException(error)).catch(() => {});
}
