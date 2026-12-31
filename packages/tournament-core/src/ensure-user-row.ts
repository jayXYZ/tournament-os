import { ConvexError } from "convex/values";
import type { LivePlayerWrite } from "./player-writes";
import { useMutation, useQuery } from "convex/react";
import { useCallback, useEffect, useRef, useState } from "react";

import { api } from "@paper-pairings/backend/convex/_generated/api";

import { useConvexAuthReadiness } from "./auth-readiness";
import { mutationErrorMessage } from "./mutation-error";

// The fallback shown when the sign-in rejects for a reason not written for
// the user (a dropped connection, a redacted server error).
export const ACCOUNT_SETUP_FAILED_MESSAGE =
  "Something went wrong while setting up your player account. Check your connection and try again.";

// The app's sign-in: runs the backend's upsertMe once Convex has verified
// the viewer, again after every later sign-in, and again whenever a Guest
// appears under the viewer's email while the app stays open. Mounted once
// per app at the root (web's EnsureUserRowProvider, native's root layout),
// so opening the app signed in — and keeping it open — is enough for
// everything the sign-in triggers:
//
// - a Clerk session can exist before its users row does (first visit), so
//   api.users.me stays null until something creates the row — this does,
//   and Convex reactivity re-renders any subscribed query once it lands;
// - name and avatar are refreshed from the identity on later visits;
// - the Claim (CONTEXT.md "Claim") hands the account every Guest entry an
//   organizer enrolled under its email. Player pages only query, so without
//   this the enrolled player opening their event page would read as not
//   registered until some mutation happened to run the sign-in — and an
//   enrollment made after the app opened would wait for the next page load,
//   while the event page kept showing the player unregistered. So the
//   sign-in subscribes to whether such a Guest exists (users.ts
//   hasUnclaimedGuest) and runs again when the answer turns true: the entry
//   is claimed as the enrollment lands, with no polling and no write while
//   there is nothing to claim. An answer that stays true runs nothing more:
//   that is a Guest the Claim leaves whole (a collision in another event,
//   or a history the scheduled walk is merging), and a further enrollment
//   under that same Guest is the targeted Claim's to take (registerSelf,
//   the checkout).
//
// It waits for account setup (users.ts needsPlayerNames): saving the names a
// player chooses is what files a new account and claims its entries, so
// nothing is listed under the provider's name in the meantime.
//
// It waits for the viewer auth readiness (auth-readiness.ts): a mutation
// fired during the token-lag window would run unauthenticated and be
// refused. It also waits for the signal's first answer before the first
// sign-in — one pipelined round trip — so that sign-in sees every
// enrollment the answer saw; run first, an enrollment landing between the
// two could be reported by the answer and claimed by nobody. `failure`
// holds the message when the upsert rejects — the backend's own refusal
// when it is one written for the user (an account with no name), else
// ACCOUNT_SETUP_FAILED_MESSAGE — so a surface whose UI blocks on the row
// can show it instead of loading forever; `retry` clears it and re-runs
// the upsert.
export function useEnsureUserRow(
  write?: LivePlayerWrite,
  live = true,
  connectionCount?: number,
): {
  failure: string | null;
  retry: () => void;
} {
  const readiness = useConvexAuthReadiness();
  const upsertMe = useMutation(api.users.upsertMe);
  const unclaimedGuest = useQuery(
    api.users.hasUnclaimedGuest,
    readiness === "ready" ? {} : "skip",
  );
  const setupDue = useQuery(
    api.users.needsPlayerNames,
    readiness === "ready" ? {} : "skip",
  );
  const [failure, setFailure] = useState<{
    message: string;
    failedConnection?: number;
  } | null>(null);
  // The signal's answer at the last sign-in this session ran, null before
  // the first: a sign-in is due on the first answer, and again when the
  // answer turns true from false.
  const signedInWith = useRef<boolean | null>(null);

  const [settingUp, setSettingUp] = useState(false);
  const retry = useCallback(() => {
    if (settingUp) return;
    setFailure(null);
    if (write) setSettingUp(true);
    (write ? write(api.users.upsertMe, {}) : upsertMe())
      .catch((error: unknown) =>
        setFailure({
          message: mutationErrorMessage(error, ACCOUNT_SETUP_FAILED_MESSAGE),
          failedConnection:
            error instanceof ConvexError ? undefined : connectionCount,
        }),
      )
      .finally(() => {
        if (write) setSettingUp(false);
      });
  }, [upsertMe, write, connectionCount, settingUp]);

  useEffect(() => {
    // Native mounts this hook per verified session. A token refresh failure
    // during a gap must not reset a server refusal or trigger a replay.
    if (!live) return;
    if (readiness !== "ready") {
      // Signed out, or not yet verified: nothing to run, and a failure from
      // an earlier session does not carry into the next.
      setFailure(null);
      signedInWith.current = null;
      return;
    }
    if (unclaimedGuest === undefined || setupDue !== false) {
      return;
    }
    // A Guest can arrive between the HTTP commit and the socket read.
    // Remember a falling edge, but consume a new Guest only once the active
    // setup has settled and the latest signal still calls for a sign-in.
    if (settingUp) {
      if (!unclaimedGuest) signedInWith.current = false;
      return;
    }
    // A transport failure permits fresh automatic sign-in only after a
    // different socket verifies this session and the Guest signal resolves.
    // Keep native server refusals for manual retry, even when a new
    // Guest arrived while the failed request was in flight.
    const due =
      write && failure
        ? failure.failedConnection !== undefined &&
          failure.failedConnection !== connectionCount
        : signedInWith.current === null ||
          (unclaimedGuest && !signedInWith.current);
    signedInWith.current = unclaimedGuest;
    if (due) {
      retry();
    }
  }, [
    readiness,
    unclaimedGuest,
    setupDue,
    retry,
    live,
    failure,
    connectionCount,
    settingUp,
    write,
  ]);

  return { failure: failure?.message ?? null, retry };
}
