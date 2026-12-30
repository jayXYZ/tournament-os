import type { api } from "@paper-pairings/backend/convex/_generated/api";

export type OutputKind = Exclude<
  keyof typeof api.broadcasts.outputs,
  "reportConnected"
>;
export type OutputRoute = { kind: OutputKind; code: string };

const PATH =
  /^\/o\/(match|timer|commentary|standings|bracket|deck|card)\/([0-9A-Z]+)\/?$/;

// An output's URL is /o/<kind>/<code>. Anything else shows nothing on air.
export function parseRoute(pathname: string): OutputRoute | null {
  const [, kind, code] = PATH.exec(pathname) ?? [];
  return kind ? { kind: kind as OutputKind, code } : null;
}
