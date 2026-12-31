import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import type { api } from "@paper-pairings/backend/convex/_generated/api";
import type { DecklistCheck } from "@paper-pairings/shared/decklist-legality";
import { mutationErrorMessage } from "./mutation-error";

type Submit = typeof api.tournaments.decklists.submitMyDecklist;
export type DecklistSubmission = FunctionArgs<Submit>;
type Refusal = Omit<DecklistCheck, "issues" | "status"> & {
  code: "DECKLIST_REFUSED";
  status: "illegal" | "unverified";
  rules: DecklistCheck["issues"][number]["rule"][];
};

// Both clients keep the draft and its base revision until ok. Only send the
// player's fields, even if a caller supplies the entire editor state.
export async function savePlayerDecklist(
  submit: (args: DecklistSubmission) => Promise<FunctionReturnType<Submit>>,
  {
    tournamentId,
    expectedRegistrationId,
    expectedRevision,
    deckName,
    maindeck,
    sideboard,
    companion,
    rawText,
  }: DecklistSubmission,
) {
  try {
    const id = await submit({
      tournamentId,
      expectedRegistrationId,
      expectedRevision,
      deckName,
      maindeck,
      sideboard,
      companion,
      rawText,
    });
    return { ok: true, id } as const;
  } catch (error) {
    const data: unknown = error instanceof ConvexError ? error.data : null;
    if (
      typeof data === "object" &&
      data !== null &&
      "code" in data &&
      data.code === "DECKLIST_REFUSED" &&
      "status" in data &&
      (data.status === "illegal" || data.status === "unverified") &&
      "rules" in data &&
      Array.isArray(data.rules)
    ) {
      const refusal = data as Refusal;
      const message =
        refusal.status === "illegal"
          ? "Submission blocked. Correct the illegal list and try again."
          : "Unable to verify this list. Retry or contact staff.";
      return { ok: false, refusal, message } as const;
    }
    return {
      ok: false,
      refusal: null,
      message: mutationErrorMessage(error, "Could not submit the decklist."),
    } as const;
  }
}
