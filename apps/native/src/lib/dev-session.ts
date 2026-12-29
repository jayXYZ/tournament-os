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
// no longer the one to wait for, with the error if it was dropped and couldn't
// be restored. The ticket is a credential: nothing here logs or keeps it.
export function runSessionLink(
  clerk: Clerk,
  ticket: string | null,
  onEnd: (error?: unknown) => void,
): Promise<string | null> {
  const run = queue.then(async () => {
    await stopHolding();
    // clerk.signOut does nothing while the client lists no sessions, which is
    // also how a stale response leaves it. Ask the server first.
    await clerk.client?.reload();
    // Single-session Clerk refuses a sign-in while a session exists.
    await clerk.signOut();
    // It also does nothing for a session that is still active here but gone
    // from the server, so drop that one locally.
    if (clerk.session) await clerk.setActive({ session: null });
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
// The server decides: a session it no longer lists is never kept or brought
// back. A sign-out, another session or a failed restore ends the hold.
function holdSession(
  clerk: Clerk,
  sessionId: string,
  onEnd: (error?: unknown) => void,
): () => Promise<void> {
  let held = true;
  let restoring: Promise<void> | null = null;
  let unsubscribe = () => {};
  const end = (error?: unknown) => {
    if (!held) return;
    held = false;
    unsubscribe();
    onEnd(error);
  };
  const isActive = () => clerk.session?.id === sessionId;
  const drop = async (error?: unknown) => {
    end(error);
    if (isActive()) await clerk.setActive({ session: null });
  };
  const restore = async () => {
    // The session can end while setActive is running, and its late response
    // would then activate a session that is gone. So activating it doesn't
    // finish a restore. The server listing it afterwards does.
    for (let activations = 0; ; activations++) {
      const client = await clerk.client?.reload();
      if (!client?.signedInSessions.some(({ id }) => id === sessionId)) {
        return drop();
      }
      if (isActive() || !held) return;
      if (activations === 3) {
        throw new Error("Clerk kept dropping the new session.");
      }
      await clerk.setActive({ session: sessionId });
    }
  };
  unsubscribe = clerk.addListener(({ session }) => {
    // Clerk sets the session to undefined as signOut starts, before its
    // request. A client that arrives without the session sets it to null.
    if (session === undefined || (session && session.id !== sessionId)) {
      end();
    } else if (session === null && held && !restoring) {
      restoring = restore()
        // Without the server's answer the session can't be trusted.
        .catch(drop)
        .finally(() => {
          restoring = null;
        });
    }
  });
  // addListener calls back at once, before unsubscribe is assigned.
  if (!held) unsubscribe();
  return async () => {
    end();
    // A restore that is activating the session would otherwise finish after
    // the next link's sign-out.
    await restoring;
  };
}
