import { api } from "@paper-pairings/backend/convex/_generated/api";
import {
  savePlayerDecklist,
  type DecklistSubmission,
} from "@paper-pairings/core";
import {
  checkDecklist,
  type DecklistPolicy,
} from "@paper-pairings/shared/decklist-legality";
import type { FunctionReturnType } from "convex/server";

// The editor keeps this draft across policy updates and refusals. Rebuild
// these actions from the current subscription without rebasing its revision.
type Submit = typeof api.tournaments.decklists.submitMyDecklist;
export function nativeDecklistActions(
  client: {
    mutation: (
      ref: Submit,
      args: DecklistSubmission,
    ) => Promise<FunctionReturnType<Submit>>;
  },
  draft: DecklistSubmission,
  policy: DecklistPolicy & { dataVersion: string },
  now: number,
) {
  return {
    preview: checkDecklist(draft, policy, draft.expectedRevision + 1, now),
    submit: () =>
      savePlayerDecklist(
        (args) =>
          client.mutation(api.tournaments.decklists.submitMyDecklist, args),
        draft,
      ),
  };
}
