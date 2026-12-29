import type { useClerk } from "@clerk/expo";

type Clerk = ReturnType<typeof useClerk>;

// The Clerk half of the development session links (src/app/dev/[action].tsx).
//
// Clerk's native SDK keeps its own client. When JS signs out, native
// refreshes, sees the change, and has JS fetch the client again in the
// background. If that response was built before the ticket was redeemed but
// arrives after setActive, it overwrites the client with "no sessions".
// JS then stays signed out while the server still has the new session.
// @clerk/expo discards such a response only when JS signed out after the
// fetch began, and offers nothing to wait on.

// Links share one Clerk client, so a link waits for the one before it: a
// sign-out still in flight would otherwise end the session a later link made.
let queue: Promise<unknown> = Promise.resolve();
let stopHolding = async () => {};

// Ends the current session and, given a ticket, redeems it. Resolves with the
// new session's ID, or null after a sign-out. onEnd runs once that session is
// no longer the one to wait for. The ticket is a credential: nothing here logs
// or keeps it.
export function runSessionLink(
  clerk: Clerk,
  ticket: string | null,
  onEnd: () => void,
): Promise<string | null> {
  const run = queue.then(async () => {
    await stopHolding();
    // Single-session Clerk refuses a sign-in while a session exists.
    await clerk.signOut();
    if (ticket === null) return null;
    if (!clerk.client) throw new Error("Clerk has no client to sign in with.");
    const attempt = await clerk.client.signIn.create({
      strategy: "ticket",
      ticket,
    });
    const sessionId = attempt.createdSessionId;
    if (attempt.status !== "complete" || !sessionId) {
      throw new Error(`Sign-in stopped at status ${attempt.status}.`);
    }
    await clerk.setActive({ session: sessionId });
    stopHolding = holdSession(clerk, sessionId, onEnd);
    return sessionId;
  });
  queue = run.catch(() => {});
  return run;
}

// Restores the link's session if a stale client response drops it. The
// response can arrive after the link closes, so this outlives the screen.
// The server decides: the client is fetched again and the session is only
// reactivated if it is still there. Any sign-out or other session ends the
// hold, so it never brings back a session someone meant to leave.
function holdSession(
  clerk: Clerk,
  sessionId: string,
  onEnd: () => void,
): () => Promise<void> {
  let held = true;
  let restoring: Promise<void> | null = null;
  let unsubscribe = () => {};
  const end = () => {
    if (!held) return;
    held = false;
    unsubscribe();
    onEnd();
  };
  const restore = async () => {
    const client = await clerk.client?.reload();
    // The hold can end during the request.
    if (!held) return;
    if (client?.signedInSessions.some(({ id }) => id === sessionId)) {
      await clerk.setActive({ session: sessionId });
    } else {
      end();
    }
  };
  unsubscribe = clerk.addListener(({ session }) => {
    // Clerk sets the session to undefined as signOut starts, before its
    // request. A client that arrives without the session sets it to null.
    if (session === undefined || (session && session.id !== sessionId)) {
      end();
    } else if (session === null && held && !restoring) {
      // A failed request leaves the app signed out, as it would have been.
      restoring = restore()
        .catch(() => {})
        .finally(() => {
          restoring = null;
        });
    }
  });
  // addListener calls back at once, before unsubscribe is assigned.
  if (!held) unsubscribe();
  return async () => {
    end();
    // clerk.signOut does nothing while the client lists no sessions, so the
    // next link needs the client this is fetching.
    await restoring;
  };
}
