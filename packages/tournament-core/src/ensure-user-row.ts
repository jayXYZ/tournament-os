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

// How long before one session may sign in again for the same thing. A session's
// token lasts about a minute, so by then one that was out of date has caught up.
const SIGN_IN_AGAIN_MS = 2 * 60_000;

// The app's sign-in: runs the backend's upsertMe when Convex has verified the
// viewer and their account has something to settle, and again whenever that
// becomes true while the app stays open. An account already in order is only
// read, so an ordinary page load writes nothing. Mounted once per app at the
// root (web's EnsureUserRowProvider, native's root layout), so opening the app
// signed in — and keeping it open — is enough for everything the sign-in
// triggers:
//
// - a Clerk session can exist before its users row does (first visit), so
//   api.users.me stays null until something creates the row — this does,
//   and Convex reactivity re-renders any subscribed query once it lands;
// - name, avatar and email follow the identity, and invitations to an
//   organization are accepted (users.ts signInDue names what there is of
//   this to do);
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
// refused. It also waits for both signals' first answers — one pipelined
// round trip — since they decide whether to sign in at all. `failure`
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
  const accountDue = useQuery(
    api.users.signInDue,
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
  // What this session has signed in for. A Guest signal that stays true is one
  // the Claim leaves alone. An account key can come back when another session
  // with a different token writes its own version. Answering at once would have
  // the two undo each other, so the same key waits, by when it last ran.
  const signedInWith = useRef({
    guest: false,
    accounts: new Map<string, number>(),
  });
  const [rechecks, recheck] = useState(0);

  const [settingUp, setSettingUp] = useState(false);
  const retry = useCallback(() => {
    if (settingUp) return;
    setFailure(null);
    // One at a time. Offline, Convex queues each call and sends them all once
    // it reconnects.
    setSettingUp(true);
    (write ? write(api.users.upsertMe, {}) : upsertMe())
      .catch((error: unknown) =>
        setFailure({
          message: mutationErrorMessage(error, ACCOUNT_SETUP_FAILED_MESSAGE),
          failedConnection:
            error instanceof ConvexError ? undefined : connectionCount,
        }),
      )
      .finally(() => setSettingUp(false));
  }, [upsertMe, write, connectionCount, settingUp]);

  useEffect(() => {
    // Native mounts this hook per verified session. A token refresh failure
    // during a gap must not reset a server refusal or trigger a replay.
    if (!live) return;
    if (readiness !== "ready") {
      // Signed out, or not yet verified: nothing to run, and a failure from
      // an earlier session does not carry into the next.
      setFailure(null);
      signedInWith.current = { guest: false, accounts: new Map() };
      return;
    }
    if (
      unclaimedGuest === undefined ||
      accountDue === undefined ||
      setupDue !== false
    ) {
      return;
    }
    const last = signedInWith.current;
    // A Guest can arrive between the HTTP commit and the socket read.
    // Remember a falling edge, but consume a new Guest only once the active
    // setup has settled and the latest signal still calls for a sign-in.
    if (settingUp) {
      last.guest &&= unclaimedGuest;
      return;
    }
    // A transport failure permits fresh automatic sign-in only after a
    // different socket verifies this session and the Guest signal resolves.
    // Keep native server refusals for manual retry, even when a new
    // Guest arrived while the failed request was in flight.
    const now = Date.now();
    const ranAt =
      accountDue === null ? undefined : last.accounts.get(accountDue);
    const wait = ranAt === undefined ? 0 : ranAt + SIGN_IN_AGAIN_MS - now;
    const due =
      write && failure
        ? failure.failedConnection !== undefined &&
          failure.failedConnection !== connectionCount
        : (unclaimedGuest && !last.guest) ||
          (accountDue !== null &&
            (ranAt === undefined || (wait <= 0 && !failure)));
    last.guest = unclaimedGuest;
    if (accountDue !== null && (due || ranAt === undefined))
      last.accounts.set(accountDue, now);
    if (due) {
      retry();
    }
    // Look again then, in case it is still due. A refusal waits for a manual
    // retry instead.
    if (accountDue === null || failure) return;
    const timer = setTimeout(
      () => recheck((count) => count + 1),
      due || wait <= 0 ? SIGN_IN_AGAIN_MS : wait,
    );
    return () => clearTimeout(timer);
  }, [
    readiness,
    unclaimedGuest,
    accountDue,
    setupDue,
    retry,
    live,
    failure,
    connectionCount,
    settingUp,
    write,
    rechecks,
  ]);

  return { failure: failure?.message ?? null, retry };
}
