import type { Catalog } from "@paper-pairings/shared/decklist-coverage";
import type { api } from "@paper-pairings/backend/convex/_generated/api";
import {
  savePlayerDecklist,
  type DecklistSubmission,
} from "@paper-pairings/core";
import {
  checkDecklist,
  decklistPolicyKey,
  type DecklistPolicy,
} from "@paper-pairings/shared/decklist-legality";
import type { FunctionReturnType } from "convex/server";

// The editor keeps this draft across policy updates and refusals. Rebuild
// these actions from the current subscription without rebasing its revision.
type Submit = typeof api.tournaments.decklists.submitMyDecklist;
export function nativeDecklistActions(
  submit: (args: DecklistSubmission) => Promise<FunctionReturnType<Submit>>,
  draft: DecklistSubmission,
  policy: DecklistPolicy & { dataVersion: string; revision: number },
  now: number,
  catalog: Catalog | null,
) {
  return {
    policyKey: decklistPolicyKey(policy, now, catalog),
    // Reads every card, so only when asked.
    get preview() {
      return checkDecklist(
        draft,
        policy,
        draft.expectedRevision + 1,
        now,
        catalog,
      );
    },
    submit: () => savePlayerDecklist(submit, draft),
  };
}
