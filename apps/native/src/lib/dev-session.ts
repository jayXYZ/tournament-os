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
// Resolves with the sessions the hold saw.
let stopHolding = async () => new Set<string>();
// The sessions links have ended. A request that began before the sign-out can
// still make one active here when it finishes.
const ended = new Set<string>();

// How often to ask the server again when the session keeps changing.
const MAX_ROUNDS = 8;

// Ends the current session and, given a ticket, redeems it. Resolves with the
// new session's ID, or null after a sign-out. onEnd runs once that session is
// no longer the one to wait for, with the error if it was dropped and couldn't
// be restored. The ticket is a credential: nothing here logs or stores it.
export function runSessionLink(
  clerk: Clerk,
  ticket: string | null,
  onEnd: (error?: unknown) => void,
): Promise<string | null> {
  const run = queue.then(async () => {
    // This link ends those sessions too, and Clerk may no longer list them.
    for (const id of await stopHolding()) ended.add(id);
    // clerk.signOut does nothing while the client lists no sessions, which is
    // also how a stale response leaves it. So only the server's word that none
    // are left ends this. Single-session Clerk refuses a sign-in until then.
    for (let round = 0, left = true; left; round++) {
      if (round === MAX_ROUNDS) {
        throw new Error("Clerk kept changing the session.");
      }
      // Recorded first, because the reload can drop it.
      if (clerk.session) ended.add(clerk.session.id);
      const listed = await askServer(clerk);
      for (const id of listed ?? []) ended.add(id);
      for (const { id } of clerk.client?.sessions ?? []) ended.add(id);
      await clerk.signOut();
      left = listed?.length !== 0;
    }
    // It also does nothing for a session that is still active here but gone
    // from the server, so drop that one locally.
    if (clerk.session) await clerk.setActive({ session: null });
    // Stay signed out, also if the ticket fails. The new session ends this.
    const signedOut = holdSession(clerk, null, ticket ? () => {} : onEnd);
    stopHolding = signedOut.stop;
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
    await signedOut.stop();
    const hold = holdSession(clerk, sessionId, onEnd);
    stopHolding = hold.stop;
    await hold.check();
    return sessionId;
  });
  queue = run.catch(() => {});
  return run;
}

// Clerk sets the session to undefined as signOut starts, before its request. A
// client that arrives without the session sets it to null.
const currentId = (clerk: Clerk) => clerk.session && clerk.session.id;

// Asks the server which sessions exist. Null means there is no answer to trust
// yet. Clerk writes the answers to its own requests into the same client, so an
// older one can replace ours before it is read here. Two in a row have to agree.
async function askServer(clerk: Clerk) {
  const first = await readServer(clerk);
  const second = first && (await readServer(clerk));
  return first?.join() === second?.join() ? second : null;
}

// Null means the session changed while the answer was on its way, so it may
// describe the server before that.
async function readServer(clerk: Clerk) {
  const { client } = clerk;
  if (!client) return [];
  const before = currentId(clerk);
  let changed = false;
  const stopWatching = clerk.addListener(() => {
    if (currentId(clerk) !== before) changed = true;
  });
  try {
    await client.reload();
  } finally {
    stopWatching();
  }
  if (!changed) {
    return client.signedInSessions.map(({ id }) => id);
  }
  // Reading the answer also replaced Clerk's own list, and clerk.signOut does
  // nothing for a session that isn't on it.
  const { session } = clerk;
  if (session && !client.sessions.some(({ id }) => id === session.id)) {
    client.sessions = [session];
  }
  return null;
}

// Keeps the app on what the link asked for: its session, or none after a
// sign-out. A response that was already on its way can change that, even after
// the link closes, so this outlives the screen. A session a link ended is
// always replaced. The link's own is only restored while the server lists it.
// Any other session counts as a sign-in from elsewhere if the server lists it.
// That ends the hold, as do a sign-out and a failed check. A check already
// running then still finishes, so it can't leave Clerk disagreeing with the
// server about that sign-in.
function holdSession(
  clerk: Clerk,
  expected: string | null,
  onEnd: (error?: unknown) => void,
) {
  let held = true;
  let checking: Promise<void> | null = null;
  const seen = new Set(expected === null ? [] : [expected]);
  let unsubscribe = () => {};
  const isElsewhere = (id: string) => id !== expected && !ended.has(id);
  const end = (error?: unknown) => {
    if (!held) return;
    held = false;
    unsubscribe();
    onEnd(error);
  };
  // The last session a check activated. A check only fails before the server
  // has confirmed it.
  let unconfirmed: string | null = null;
  // Makes the app agree with the server. Activating a session is a request
  // too, and the session can end during it, so the server is asked again after.
  const reconcile = async () => {
    let refusal: unknown;
    for (let round = 0; round < MAX_ROUNDS; round++) {
      // A sign-out is running, and it settles the session itself.
      if (currentId(clerk) === undefined) return end();
      const listed = await askServer(clerk);
      if (!listed) continue;
      const target =
        held && expected !== null && listed.includes(expected)
          ? expected
          : (listed.find(isElsewhere) ?? null);
      if (target !== null) seen.add(target);
      if (target !== expected) end();
      if (currentId(clerk) === target) return;
      if (target === null) return clerk.setActive({ session: null });
      // There would be no round left to check this activation.
      if (round === MAX_ROUNDS - 1) break;
      unconfirmed = target;
      // A refusal can mean the session just ended, so ask again then too.
      refusal = undefined;
      await clerk.setActive({ session: target }).catch((error: unknown) => {
        refusal = error;
      });
    }
    throw refusal ?? new Error("Clerk kept changing the session.");
  };
  // Without the server's answer, neither the link's session nor one the check
  // activated can be trusted.
  const drop = async (error: unknown) => {
    end(error);
    const id = currentId(clerk);
    if (id && (id === unconfirmed || !isElsewhere(id))) {
      await clerk.setActive({ session: null });
    }
  };
  const check = async () => {
    checking ??= reconcile()
      .catch(drop)
      .finally(() => {
        checking = null;
        // A change can land after the check's last look at the session.
        if (held && currentId(clerk) !== expected) void check();
      });
    await checking;
  };
  unsubscribe = clerk.addListener(({ session }) => {
    if (session === undefined) end();
    else if (held && (session?.id ?? null) !== expected) void check();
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
      return seen;
    },
  };
}
