export type OutputKind = "match" | "timer";
export type OutputRoute = { kind: OutputKind; code: string };

const PATH = /^\/o\/(match|timer)\/([0-9A-Z]+)\/?$/;

// An output's URL is /o/<kind>/<code>. Anything else shows nothing on air.
export function parseRoute(pathname: string): OutputRoute | null {
  const [, kind, code] = PATH.exec(pathname) ?? [];
  return kind ? { kind: kind as OutputKind, code } : null;
}
