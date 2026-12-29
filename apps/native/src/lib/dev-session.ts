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
    if (ticket === null) {
      stopHolding = holdSession(clerk, null, onEnd).stop;
      return null;
    }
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
    const hold = holdSession(clerk, sessionId, onEnd);
    stopHolding = hold.stop;
    // The session can end while setActive is running, and its late response
    // would still activate it here.
    await hold.check();
    return sessionId;
  });
  queue = run.catch(() => {});
  return run;
}

// Keeps the app on what the link asked for: its session, or none after a
// sign-out. A response that was already on its way can change that, even after
// the link closes, so this outlives the screen. The server decides: its answer
// is fetched each time, and a session it doesn't list is never kept or brought
// back. A sign-out, a later sign-in or a failed check ends the hold.
function holdSession(
  clerk: Clerk,
  expected: string | null,
  onEnd: (error?: unknown) => void,
) {
  let held = true;
  let checking: Promise<void> | null = null;
  let unsubscribe = () => {};
  const matches = () => (clerk.session?.id ?? null) === expected;
  const end = (error?: unknown) => {
    if (!held) return;
    held = false;
    unsubscribe();
    onEnd(error);
  };
  // Leaves the link's session, but not one someone signed in to since.
  const drop = async (error?: unknown) => {
    end(error);
    if (expected && matches()) await clerk.setActive({ session: null });
  };
  const reconcile = async () => {
    // Activating a session doesn't finish this, for the reason above. The
    // server's answer afterwards does.
    for (let activations = 0; ; activations++) {
      const listed = (await clerk.client?.reload())?.signedInSessions ?? [];
      const current = expected
        ? listed.some(({ id }) => id === expected)
        : listed.length === 0;
      if (!current) return drop();
      if (matches() || !held) return;
      if (activations === 3) {
        throw new Error("Clerk kept changing the session.");
      }
      await clerk.setActive({ session: expected });
    }
  };
  const check = () =>
    (checking ??= reconcile()
      // Without the server's answer the session can't be trusted.
      .catch(drop)
      .finally(() => {
        checking = null;
      }));
  unsubscribe = clerk.addListener(({ session }) => {
    // Clerk sets the session to undefined as signOut starts, before its
    // request. A client that arrives without the session sets it to null.
    if (session === undefined) {
      if (expected) end();
    } else if (held && !matches()) {
      void check();
    }
  });
  // addListener calls back at once, before unsubscribe is assigned.
  if (!held) unsubscribe();
  return {
    check,
    stop: async () => {
      end();
      // A check that is activating the session would otherwise finish after
      // the next link's sign-out.
      await checking;
    },
  };
}
