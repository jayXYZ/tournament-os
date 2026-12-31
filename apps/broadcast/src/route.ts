import type { OutputKind } from "@paper-pairings/broadcast-renderer";

export type OutputRoute = { kind: OutputKind; code: string };

const PATH =
  /^\/o\/(match|timer|commentary|standings|bracket|deck|card)\/([0-9A-Z]+)\/?$/;

// An output's URL is /o/<kind>/<code>. Anything else shows nothing on air.
export function parseRoute(pathname: string): OutputRoute | null {
  const [, kind, code] = PATH.exec(pathname) ?? [];
  return kind ? { kind: kind as OutputKind, code } : null;
}
