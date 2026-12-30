// Sentry copies the page URL into every report, and an output code is the only
// thing guarding live data. Nothing else here looks like one, so any long run
// of capitals and digits is masked, however the text around it is encoded.
const outputCode = /[0-9A-Z]{20,}/g;

// Edits in place, because Sentry's payloads can hold circular references.
export function withoutCodes<T>(value: T, seen = new WeakSet<object>()): T {
  if (typeof value === "string")
    return value.replace(outputCode, "[redacted]") as T;
  if (typeof value !== "object" || value === null || seen.has(value))
    return value;
  seen.add(value);
  const fields = value as Record<string, unknown>;
  for (const key of Object.keys(fields)) {
    // Sentry's own live scopes and clients, which are never sent.
    if (key === "sdkProcessingMetadata") continue;
    const next = withoutCodes(fields[key], seen);
    // An unchanged field may sit on a frozen object, which rejects writes.
    if (next !== fields[key]) fields[key] = next;
  }
  return value;
}

const dsn = import.meta.env.VITE_SENTRY_DSN;
const sentry = dsn
  ? import("@sentry/browser").then((module) => {
      module.init({
        dsn,
        environment: import.meta.env.MODE,
        beforeSend: (event) => withoutCodes(event),
        beforeBreadcrumb: (breadcrumb) => withoutCodes(breadcrumb),
      });
      return module;
    })
  : null;

const reported = new Set<string>();

// Never shown on stream. A failure that repeats is sent once per page load.
export function reportError(error: unknown) {
  // Convex numbers every failed request.
  const message = String(error).replace(/\[Request ID: [^\]]*\]\s*/g, "");
  if (reported.has(message)) return;
  reported.add(message);
  console.error(withoutCodes(message));
  void sentry?.then((module) => module.captureException(error)).catch(() => {});
}
