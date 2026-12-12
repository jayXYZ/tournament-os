import type { TournamentFormat } from "./tournament-creation-utils";
import manifest from "./standard-manifest.json";

export const standardVersion = manifest.version;
export const standardAvailableFrom = Date.parse(manifest.availableFrom);
export const standardExpiry = Date.parse(manifest.expires);
export function coverage(format: TournamentFormat, now: number) {
  if (format !== "standard") return "unsupported";
  if (now >= standardExpiry) return "expired";
  if (!(now >= standardAvailableFrom && now < standardExpiry))
    return "unavailable";
  return null;
}
