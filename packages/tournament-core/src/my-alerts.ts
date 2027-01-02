import { useQuery_experimental as useObservation } from "convex/react";

import { api } from "@paper-pairings/backend/convex/_generated/api";

import { useAuthedQueryArgs } from "./auth-readiness";

// The website reads this on every page, so it has its own file. In hooks.ts
// it would bring every hook there into the code each page downloads.

// Every event the viewer is playing in, for the website's alerts. Pass null to
// stop listening. This is read on every page, so a failed read must report
// nothing instead of throwing and taking the page down.
export function useMyAlerts(observation: number | null) {
  const result = useObservation({
    query: api.tournaments.player.getMyAlerts,
    args: useAuthedQueryArgs(observation === null ? null : { observation }),
  });
  return result.status === "success" ? result.data : undefined;
}
