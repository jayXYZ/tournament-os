import { useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { useRef, useState } from "react";

import { api } from "@paper-pairings/backend/convex/_generated/api";
import {
  type PlayerNamesDraft,
  type PlayerNamesErrors,
  parsePlayerNames,
} from "@paper-pairings/shared/player-name";

import { useConvexAuthReadiness } from "./auth-readiness";
import { mutationErrorMessage } from "./mutation-error";
import type { LivePlayerWrite } from "./player-writes";

// Whether to open account setup (CONTEXT.md "Player Name"). Undefined until
// the backend has verified the viewer and answered. A connection or token gap
// keeps the last answer so a half-filled form stays mounted. Mount the caller
// keyed by the signed-in session, so no answer reaches another account.
export function useNeedsPlayerNames() {
  const readiness = useConvexAuthReadiness();
  const answer = useQuery(
    api.users.needsPlayerNames,
    readiness === "ready" ? {} : "skip",
  );
  const [needed, setNeeded] = useState<boolean>();
  if (answer !== undefined && answer !== needed) setNeeded(answer);
  return answer ?? needed;
}

// The names form behind account setup and settings on both apps. Field errors
// appear on the first submit and clear as each field changes. `write` is the
// caller's useLivePlayerWrite: a queued mutation could wait out an account
// switch and save one player's names under another.
export function usePlayerNamesForm({
  initial,
  onSaved,
  write,
}: {
  initial?: Partial<PlayerNamesDraft>;
  onSaved?: () => void;
  write: LivePlayerWrite;
}) {
  const [draft, setDraft] = useState<PlayerNamesDraft>({
    username: initial?.username ?? "",
    firstName: initial?.firstName ?? "",
    lastName: initial?.lastName ?? "",
    listedAs: initial?.listedAs,
  });
  const [errors, setErrors] = useState<PlayerNamesErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);

  function change(values: Partial<PlayerNamesDraft>) {
    setDraft((current) => ({ ...current, ...values }));
    setErrors((current) => {
      const next = { ...current };
      for (const field of Object.keys(values)) {
        delete next[field as keyof PlayerNamesErrors];
      }
      return next;
    });
    setFailure(null);
  }

  async function submit() {
    if (saving.current) return;
    const parsed = parsePlayerNames(draft);
    if ("errors" in parsed) {
      setErrors(parsed.errors);
      return;
    }
    saving.current = true;
    setBusy(true);
    setFailure(null);
    try {
      await write(api.users.savePlayerNames, parsed.names);
      setDraft(parsed.names);
      onSaved?.();
    } catch (error) {
      // Only the server's own refusals: a live write's transport errors
      // talk about the event.
      const fallback =
        "Could not save your names. Check your connection and try again.";
      setFailure(
        error instanceof ConvexError
          ? mutationErrorMessage(error, fallback)
          : fallback,
      );
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return { draft, errors, failure, busy, change, submit };
}

export type PlayerNamesForm = ReturnType<typeof usePlayerNamesForm>;
