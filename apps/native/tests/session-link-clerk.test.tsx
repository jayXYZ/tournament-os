// @vitest-environment node
import Module, { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { runSessionLink } from "@/lib/dev-session";

// Runs the session link against the installed clerk-js and @clerk/expo native
// sync, with an in-memory Clerk API and native SDK. Every request is answered
// at once unless a test holds its response, so nothing here depends on timing.

const require = createRequire(import.meta.url);
const expoDist = dirname(require.resolve("@clerk/expo"));
const clerkDist = dirname(
  createRequire(join(expoDist, "index.js")).resolve("@clerk/clerk-js"),
);

const encode = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
const jwt = (payload: object) => `${encode({})}.${encode(payload)}.signature`;

let sessions: string[] = [];
let made = 0;
let requests: string[] = [];
let failing: string | null;
// Whether a client that JS asks for by hand also comes back as an update to
// the current one, which is what `_include_client` requests.
let includesClient: boolean;
let delayed: { path: string; until: Promise<void> } | null;
let held: {
  path: string;
  after?: string;
  reached: () => void;
  until: Promise<void>;
} | null;

const user = {
  object: "user",
  id: "user_1",
  email_addresses: [],
  phone_numbers: [],
  web3_wallets: [],
  external_accounts: [],
  organization_memberships: [],
  created_at: 1,
  updated_at: 1,
};
const session = (id: string) => ({
  object: "session",
  id,
  status: "active",
  user,
  last_active_organization_id: null,
  last_active_token: { object: "token", jwt: sessionToken(id) },
  created_at: 1,
  updated_at: 1,
});
function sessionToken(sid: string) {
  const iat = Math.floor(Date.now() / 1000);
  return jwt({ sid, sub: user.id, iat, exp: iat + 60 });
}
const client = () => ({
  object: "client",
  id: "client_1",
  sessions: sessions.map(session),
  last_active_session_id: sessions[0] ?? null,
  created_at: 1,
  updated_at: 1,
});

function answer(request: string): { status: number; body: object } {
  if (request === "GET /environment") {
    return {
      status: 200,
      body: {
        auth_config: { single_session_mode: true },
        display_config: {},
        user_settings: {},
        organization_settings: {
          enabled: false,
          domains: {},
          slug: {},
          organization_creation_defaults: {},
        },
        commerce_settings: { billing: { user: {}, organization: {} } },
      },
    };
  }
  if (request === "GET /client") {
    return { status: 200, body: { response: client() } };
  }
  if (request === "DELETE /client/sessions") {
    sessions = [];
    return { status: 200, body: { response: client() } };
  }
  if (request === "POST /client/sign_ins") {
    if (sessions.length > 0) {
      return { status: 400, body: { errors: [{ code: "session_exists" }] } };
    }
    const id = `session_${++made}`;
    sessions = [id];
    return {
      status: 200,
      body: {
        response: {
          object: "sign_in",
          id: `sign_in_${made}`,
          status: "complete",
          created_session_id: id,
        },
        client: client(),
      },
    };
  }
  const [, id, verb] =
    /^POST \/client\/sessions\/([^/]+)\/(touch|tokens)/.exec(request) ?? [];
  if (!id) throw new Error(`Unexpected Clerk request: ${request}`);
  if (!sessions.includes(id)) {
    return { status: 404, body: { errors: [{ code: "resource_not_found" }] } };
  }
  return verb === "touch"
    ? { status: 200, body: { response: session(id), client: client() } }
    : { status: 200, body: { object: "token", jwt: sessionToken(id) } };
}

async function clerkApi(input: URL | string, init: RequestInit) {
  const url = new URL(input);
  const method = url.searchParams.get("_method") ?? init.method;
  const request = `${method} ${url.pathname.replace(/^\/v1/, "")}`;
  requests.push(request);
  // The links reload the client. Clerk's native sync fetches it.
  const source = url.searchParams.has("_include_client") ? "link" : "sync";
  if (delayed?.path === request) {
    const { until } = delayed;
    delayed = null;
    await until;
  }
  // The answer is fixed here. A held response is delivered later but still
  // describes this moment.
  const { status, body } =
    failing === request
      ? { status: 403, body: { errors: [{ code: "forbidden" }] } }
      : answer(request);
  if (
    includesClient &&
    status === 200 &&
    url.searchParams.has("_include_client")
  ) {
    Object.assign(body, { client: client() });
  }
  if (
    (held?.path === request || held?.path === `${source} ${request}`) &&
    (!held.after || requests.includes(held.after))
  ) {
    const { reached, until } = held;
    held = null;
    reached();
    await until;
  }
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      authorization: jwt({ id: "client_1" }),
    },
  });
}

// Holds the next response to `path`, from after the server has built it. With
// `after`, only once that request has been made. "link GET /client" and
// "sync GET /client" tell the two readers of the client apart.
function hold(path: string, after?: string) {
  const reached = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  held = { path, after, reached: reached.resolve, until: released.promise };
  return { reached: reached.promise, release: released.resolve };
}

// The native SDK: tells JS its client changed when a refresh finds it did.
let deviceToken: string | null = jwt({ id: "client_1" });
let tokenRead = Promise.resolve();
let nativeSessions = "";
let nativeReport = Promise.resolve();
let clientChanged = () => {};
const native = {
  configure: async () => {},
  getDeviceToken: async () => {
    await tokenRead;
    return deviceToken;
  },
  setDeviceToken: async (token: string | null, expected: string | null) => {
    if (expected !== deviceToken) return false;
    deviceToken = token;
    return true;
  },
  refreshClient: async () => {
    if (nativeSessions === sessions.join()) return;
    nativeSessions = sessions.join();
    await nativeReport;
    clientChanged();
  },
  addListener: (_event: string, listener: () => void) => {
    clientChanged = listener;
    return { remove() {} };
  },
};

// What a stale client response does to JS.
function dropSession() {
  clerk.client!.sessions = [];
  (
    clerk as unknown as { updateClient: (client: unknown) => void }
  ).updateClient(clerk.client);
}

// Everything here is answered from memory, so anything not held has finished
// well within these turns.
async function settle() {
  for (let turn = 0; turn < 100; turn++) await new Promise(setImmediate);
}

type Clerk = Parameters<typeof runSessionLink>[0];
let clerk: Clerk;
const loader = Module as unknown as {
  _load: (request: string, ...rest: unknown[]) => unknown;
};
const load = loader._load;

beforeAll(async () => {
  vi.stubGlobal("__DEV__", false);
  vi.stubGlobal("fetch", clerkApi);
  // These packages are CommonJS outside Vite's reach, so vi.mock can't
  // replace their react-native import.
  loader._load = function (request, ...rest) {
    if (request === "react-native") {
      return {
        Platform: { OS: "ios" },
        AppState: {
          currentState: "active",
          addEventListener: () => ({ remove() {} }),
        },
      };
    }
    return load.call(this, request, ...rest);
  };
  const { Clerk } = require(join(clerkDist, "clerk.native.js"));
  const { createClerkInstance } = require(
    join(expoDist, "provider/singleton/createClerkInstance.js"),
  );
  const { createNativeClientSync } = require(
    join(expoDist, "provider/nativeClientSync.js"),
  );
  const publishableKey = `pk_test_${btoa("test.clerk.accounts.dev$")}`;
  const sync = createNativeClientSync(
    native,
    publishableKey,
    null,
    () => undefined,
  );
  const instance = createClerkInstance(Clerk)({
    publishableKey,
    tokenCache: sync.tokenCache,
  });
  sync.attach(instance);
  await instance.load({ standardBrowser: false, telemetry: false });
  clerk = instance;
});
afterAll(() => {
  loader._load = load;
  vi.unstubAllGlobals();
});
beforeEach(async () => {
  held = null;
  delayed = null;
  failing = null;
  includesClient = false;
  tokenRead = Promise.resolve();
  nativeReport = Promise.resolve();
  await runSessionLink(clerk, "ticket", () => {});
  await vi.waitFor(() => expect(nativeSessions).toBe(sessions.join()));
  requests = [];
});

test("a client fetched before the ticket was redeemed can't sign the new session out", async () => {
  const previous = sessions[0];
  const report = Promise.withResolvers<void>();
  nativeReport = report.promise;
  const stale = hold("sync GET /client", "DELETE /client/sessions");
  // Clerk answers the background fetch that follows the sign-out before it
  // redeems the ticket, but that answer is delivered last.
  delayed = { path: "POST /client/sign_ins", until: stale.reached };
  const link = runSessionLink(clerk, "ticket", () => {});
  await settle();
  report.resolve();
  const created = await link;
  expect(created).not.toBe(previous);
  expect(clerk.session?.id).toBe(created);

  const seen: unknown[] = [];
  const unsubscribe = clerk.addListener(({ session }) =>
    seen.push(session?.id ?? session),
  );
  stale.release();
  // The stale client does drop the session, and the link restores it.
  await vi.waitFor(() => expect(seen).toContain(null));
  await vi.waitFor(() => expect(clerk.session?.id).toBe(created));
  expect(await clerk.session!.getToken()).toBeTruthy();
  unsubscribe();
});

const ticks = async (count: number) => {
  for (let tick = 0; tick < count; tick++) await Promise.resolve();
};

// Clerk's native sync writes its answer into the same client object that the
// link's check reads, so these try every order in which the two can land.
test.each(
  [false, true].flatMap((slowToken) =>
    ["the link's first request", "its first check", "its last check"].map(
      (request) => ({ slowToken, request }),
    ),
  ),
)(
  "a stale client that lands with $request can't sign the new session out (slow token: $slowToken)",
  async ({ slowToken, request }) => {
    const wrong: string[] = [];
    for (let gap = -12; gap <= 12; gap++) {
      nativeReport = Promise.resolve();
      tokenRead = Promise.resolve();
      requests = [];
      let stale: ReturnType<typeof hold>;
      let link: Promise<string | null>;
      let answer: ReturnType<typeof hold>;
      if (request === "the link's first request") {
        // The native SDK signed in again while an empty answer was under way.
        await runSessionLink(clerk, null, () => {});
        await settle();
        stale = hold("sync GET /client");
        clientChanged();
        await stale.reached;
        signInElsewhere();
        await settle();
        answer = hold("GET /client");
        link = runSessionLink(clerk, "ticket", () => {});
      } else {
        const report = Promise.withResolvers<void>();
        nativeReport = report.promise;
        stale = hold("sync GET /client", "DELETE /client/sessions");
        const redeem = Promise.withResolvers<void>();
        delayed = { path: "POST /client/sign_ins", until: redeem.promise };
        const touch = `POST /client/sessions/session_${made + 1}/touch`;
        link = runSessionLink(clerk, "ticket", () => {});
        await settle();
        report.resolve();
        await stale.reached;
        answer = hold("GET /client", touch);
        redeem.resolve();
        if (request === "its last check") {
          await answer.reached;
          const first = answer;
          answer = hold("GET /client");
          first.release();
        }
      }
      await answer.reached;
      const token = Promise.withResolvers<void>();
      if (slowToken) tokenRead = token.promise;
      if (gap < 0) stale.release();
      else answer.release();
      await ticks(Math.abs(gap));
      stale.release();
      answer.release();
      await settle();
      token.resolve();
      const created = await link.catch(String);
      await settle();
      if (clerk.session?.id !== created || sessions.join() !== created) {
        wrong.push(`${gap}: ${clerk.session?.id}, ${created}, ${sessions}`);
      }
    }
    expect(wrong).toEqual([]);
  },
);

test.each([1, 2, 3, 4])(
  "Clerk's own late activation can't undo a link when it lands with request %i of its checks",
  async (nth) => {
    const wrong: string[] = [];
    for (let gap = -12; gap <= 12; gap++) {
      const old = sessions[0];
      // Answered before the sign-out, so it lists the old session.
      const touch = hold(`POST /client/sessions/${old}/touch`);
      const activation = clerk.setActive({ session: old });
      await touch.reached;
      requests = [];
      let answer = hold(
        "GET /client",
        `POST /client/sessions/session_${made + 1}/touch`,
      );
      const link = runSessionLink(clerk, "ticket", () => {});
      for (let request = 1; request < nth; request++) {
        await Promise.race([answer.reached, link]);
        const { release } = answer;
        answer = hold("GET /client");
        release();
      }
      await Promise.race([answer.reached, link]);
      if (gap < 0) touch.release();
      else answer.release();
      await ticks(Math.abs(gap));
      touch.release();
      answer.release();
      const created = await link;
      await activation;
      await settle();
      held = null;
      if (clerk.session?.id !== created) {
        wrong.push(`${gap}: ${clerk.session?.id}`);
      }
    }
    expect(wrong).toEqual([]);
  },
);

test("a session that ends during a restore isn't kept when an older client lands with the check", async () => {
  const wrong: string[] = [];
  for (let gap = -12; gap <= 12; gap++) {
    const onEnd = vi.fn();
    const id = await runSessionLink(clerk, "ticket", onEnd);
    await settle();
    const touch = hold(`POST /client/sessions/${id}/touch`);
    dropSession();
    await touch.reached;
    // Fetched while the session was still valid.
    const stale = hold("sync GET /client");
    clientChanged();
    await stale.reached;
    sessions = [];
    nativeSessions = "";
    const answer = hold("link GET /client");
    touch.release();
    await answer.reached;
    if (gap < 0) stale.release();
    else answer.release();
    await ticks(Math.abs(gap));
    stale.release();
    answer.release();
    await settle();
    if (clerk.session || onEnd.mock.calls.length !== 1) {
      wrong.push(`${gap}: ${clerk.session?.id}, ${onEnd.mock.calls.length}`);
    }
  }
  expect(wrong).toEqual([]);
});

test("a session dropped as a check finishes is still restored", async () => {
  const wrong: number[] = [];
  for (let gap = 0; gap <= 60; gap++) {
    let answer = hold("GET /client");
    dropSession();
    // The check asks twice, restores the session and asks twice again. The
    // session is dropped again around the end of the last answer.
    for (let request = 1; request < 4; request++) {
      await answer.reached;
      const { release } = answer;
      answer = hold("GET /client");
      release();
    }
    await answer.reached;
    expect(clerk.session?.id).toBe(sessions[0]);
    answer.release();
    await ticks(gap);
    dropSession();
    await settle();
    if (clerk.session?.id !== sessions[0]) wrong.push(gap);
    if (!clerk.session) await runSessionLink(clerk, "ticket", () => {});
    await settle();
  }
  expect(wrong).toEqual([]);
});

test("a separate sign-out link first doesn't let a late native report sign the new session out", async () => {
  // Maestro's order. The native SDK reports the first link's sign-out only
  // after the second link's own.
  const report = Promise.withResolvers<void>();
  nativeReport = report.promise;
  await runSessionLink(clerk, null, () => {});
  await settle();
  const redeem = Promise.withResolvers<void>();
  delayed = { path: "POST /client/sign_ins", until: redeem.promise };
  const link = runSessionLink(clerk, "ticket", () => {});
  await settle();
  const stale = hold("sync GET /client");
  report.resolve();
  await stale.reached;
  redeem.resolve();
  const created = await link;
  stale.release();
  await settle();
  expect(clerk.session?.id).toBe(created);
  expect(sessions).toEqual([created]);
});

test("signing out after a link stays signed out", async () => {
  const onEnd = vi.fn();
  await runSessionLink(clerk, "ticket", onEnd);
  await vi.waitFor(() => expect(nativeSessions).toBe(sessions.join()));
  requests = [];
  // The server still lists the session until the request arrives.
  const arrival = Promise.withResolvers<void>();
  delayed = { path: "DELETE /client/sessions", until: arrival.promise };
  const signedOut = clerk.signOut();
  await settle();
  expect(clerk.session).toBeFalsy();
  arrival.resolve();
  await signedOut;
  await vi.waitFor(() => expect(nativeSessions).toBe(""));
  expect(clerk.session).toBeNull();
  expect(sessions).toEqual([]);
  expect(onEnd).toHaveBeenCalledOnce();
  expect(requests.filter((request) => request.includes("touch"))).toEqual([]);
});

test("a sign-out link during a restore ends the session on the server too", async () => {
  const restoring = hold("GET /client");
  dropSession();
  await restoring.reached;
  requests = [];
  const signedOut = runSessionLink(clerk, null, () => {});
  restoring.release();
  expect(await signedOut).toBeNull();
  expect(sessions).toEqual([]);
  expect(clerk.session).toBeNull();
  expect(requests.filter((request) => request.includes("touch"))).toEqual([]);
});

test.each(
  [null, "ticket"].flatMap((ticket) =>
    [false, true].flatMap((updates) =>
      [false, true].map((activating) => ({ ticket, updates, activating })),
    ),
  ),
)(
  "a link also ends a sign-in made elsewhere as it starts ($ticket, updates the client: $updates, still activating: $activating)",
  async ({ ticket, updates, activating }) => {
    await runSessionLink(clerk, null, () => {});
    await settle();
    includesClient = updates;
    // The link's first answer lists no session, and arrives after the sign-in.
    const answer = hold("GET /client");
    const link = runSessionLink(clerk, ticket, () => {});
    await answer.reached;
    const touch = activating
      ? hold(`POST /client/sessions/session_${made + 1}/touch`)
      : null;
    const elsewhere = signInElsewhere();
    await settle();
    if (touch) await touch.reached;
    expect(clerk.session?.id ?? null).toBe(activating ? null : elsewhere);
    answer.release();
    await settle();
    touch?.release();
    const created = await link;
    await settle();
    expect(created).not.toBe(elsewhere);
    expect(sessions).toEqual(created ? [created] : []);
    expect(clerk.session?.id ?? null).toBe(created);
  },
);

test.each([null, "ticket"])(
  "a link also ends a sign-in made elsewhere that Clerk hasn't announced (%s)",
  async (ticket) => {
    await runSessionLink(clerk, null, () => {});
    await settle();
    const answer = hold("GET /client");
    const link = runSessionLink(clerk, ticket, () => {});
    await answer.reached;
    const token = Promise.withResolvers<void>();
    tokenRead = token.promise;
    signInElsewhere();
    await settle();
    expect(clerk.session).toBeNull();
    answer.release();
    await settle();
    token.resolve();
    const created = await link;
    await settle();
    expect(sessions).toEqual(created ? [created] : []);
    expect(clerk.session?.id ?? null).toBe(created);
  },
);

test.each([null, "ticket"])(
  "a link also ends a sign-in made elsewhere during its sign-out (%s)",
  async (ticket) => {
    const ending = hold("DELETE /client/sessions");
    const link = runSessionLink(clerk, ticket, () => {});
    await ending.reached;
    signInElsewhere();
    await settle();
    ending.release();
    const created = await link;
    await settle();
    expect(sessions).toEqual(created ? [created] : []);
    expect(clerk.session?.id ?? null).toBe(created);
  },
);

test("a sign-out link ends a session the local client has lost but not reported", async () => {
  // Clerk empties the client as the response arrives, then reads the device
  // token before it tells anyone. The session is still active in between.
  const active = sessions;
  sessions = [];
  const stale = hold("sync GET /client");
  clientChanged();
  await stale.reached;
  sessions = active;
  const read = Promise.withResolvers<void>();
  stale.release();
  await vi.waitFor(() => {
    tokenRead = read.promise;
    expect(clerk.client!.sessions).toEqual([]);
  });
  expect(clerk.session?.id).toBe(active[0]);
  const signedOut = runSessionLink(clerk, null, () => {});
  read.resolve();
  expect(await signedOut).toBeNull();
  expect(sessions).toEqual([]);
  expect(clerk.session).toBeNull();
});

test("a session that ends while it is being restored doesn't come back", async () => {
  const onEnd = vi.fn();
  const id = await runSessionLink(clerk, "ticket", onEnd);
  await vi.waitFor(() => expect(nativeSessions).toBe(sessions.join()));
  const touch = hold(`POST /client/sessions/${id}/touch`);
  dropSession();
  await touch.reached;
  // The native SDK reports the end while the restore is still activating, and
  // has nothing more to report afterwards.
  sessions = [];
  nativeSessions = "";
  requests = [];
  clientChanged();
  await vi.waitFor(() => expect(clerk.client!.sessions).toEqual([]));
  touch.release();
  await vi.waitFor(() =>
    expect(onEnd).toHaveBeenCalledExactlyOnceWith(undefined),
  );
  await vi.waitFor(() => expect(clerk.session).toBeNull());
});

test("a session whose restore can't be confirmed is dropped", async () => {
  const onEnd = vi.fn();
  const id = await runSessionLink(clerk, "ticket", onEnd);
  await vi.waitFor(() => expect(nativeSessions).toBe(sessions.join()));
  const touch = hold(`POST /client/sessions/${id}/touch`);
  dropSession();
  await touch.reached;
  sessions = [];
  nativeSessions = "";
  failing = "GET /client";
  touch.release();
  await vi.waitFor(() =>
    expect(onEnd).toHaveBeenCalledExactlyOnceWith(expect.any(Error)),
  );
  await vi.waitFor(() => expect(clerk.session).toBeNull());
});

test("a session that ends while the link activates it isn't kept", async () => {
  await runSessionLink(clerk, null, () => {});
  await vi.waitFor(() => expect(nativeSessions).toBe(""));
  const onEnd = vi.fn();
  const touch = hold(`POST /client/sessions/session_${made + 1}/touch`);
  const link = runSessionLink(clerk, "ticket", onEnd);
  await touch.reached;
  sessions = [];
  clientChanged();
  await vi.waitFor(() => expect(clerk.client!.sessions).toEqual([]));
  touch.release();
  await link;
  expect(onEnd).toHaveBeenCalledExactlyOnceWith(undefined);
  expect(clerk.session).toBeNull();
});

test("Clerk's own late activation can't undo a sign-out link", async () => {
  // Clerk starts activating the session itself, and its request outlives the
  // link's sign-out.
  const id = sessions[0];
  const touch = hold(`POST /client/sessions/${id}/touch`);
  const activation = clerk.setActive({ session: id });
  await touch.reached;
  await runSessionLink(clerk, null, () => {});
  expect(sessions).toEqual([]);
  // The native SDK has reported the sign-out, so nothing else corrects this.
  await vi.waitFor(() => expect(nativeSessions).toBe(""));
  await settle();
  touch.release();
  await activation;
  await vi.waitFor(() => expect(clerk.session).toBeNull());
  await settle();
  expect(clerk.session).toBeNull();
});

test("Clerk's own late activation can't replace the link's session", async () => {
  const id = sessions[0];
  const touch = hold(`POST /client/sessions/${id}/touch`);
  const activation = clerk.setActive({ session: id });
  await touch.reached;
  const onEnd = vi.fn();
  const created = await runSessionLink(clerk, "ticket", onEnd);
  touch.release();
  await activation;
  await vi.waitFor(() => expect(clerk.session?.id).toBe(created));
  expect(sessions).toEqual([created]);
  expect(onEnd).not.toHaveBeenCalled();
});

const cases = [null, "ticket"].flatMap((ticket) =>
  ["the link's own", "another"].flatMap((which) =>
    [false, true].map((fails) => ({ ticket, which, fails })),
  ),
);
test.each(cases)(
  "a session that is gone everywhere can't come back after a link ($ticket, $which, check fails: $fails)",
  async ({ ticket, which, fails }) => {
    if (which === "another") {
      signInElsewhere();
      await settle();
    }
    const id = sessions[0];
    expect(clerk.session?.id).toBe(id);
    const touch = hold(`POST /client/sessions/${id}/touch`);
    const activation = clerk.setActive({ session: id });
    await touch.reached;
    // It ends on the server, and JS drops it before the link starts.
    sessions = [];
    nativeSessions = "";
    clientChanged();
    await settle();
    expect(clerk.session).toBeNull();
    const created = await runSessionLink(clerk, ticket, () => {});
    await settle();
    if (fails) failing = "GET /client";
    touch.release();
    await activation;
    await settle();
    // Without the server's answer the link's own session isn't kept either.
    expect(clerk.session?.id ?? null).toBe(fails ? null : created);
    expect(sessions).toEqual(created ? [created] : []);
  },
);

test.each(["here", "on the server"])(
  "a session no link has seen, known only %s, is still kept out after a sign-out link",
  async (where) => {
    // The app's sign-out ends the hold, so nothing records the next session.
    await clerk.signOut();
    await settle();
    const id = signInElsewhere();
    await settle();
    expect(clerk.session?.id).toBe(id);
    const touch = hold(`POST /client/sessions/${id}/touch`);
    const activation = clerk.setActive({ session: id });
    await touch.reached;
    if (where === "here") {
      sessions = [];
      nativeSessions = "";
    } else {
      dropSession();
      expect(clerk.session).toBeNull();
    }
    await runSessionLink(clerk, null, () => {});
    await settle();
    // The server can't be asked about it either.
    failing = "GET /client";
    touch.release();
    await activation;
    await settle();
    expect(clerk.session).toBeNull();
  },
);

test.each([null, "ticket"])(
  "an ended session doesn't stay when the check on it fails (ticket: %s)",
  async (ticket) => {
    const id = sessions[0];
    const touch = hold(`POST /client/sessions/${id}/touch`);
    const activation = clerk.setActive({ session: id });
    await touch.reached;
    await runSessionLink(clerk, ticket, () => {});
    await vi.waitFor(() => expect(nativeSessions).toBe(sessions.join()));
    await settle();
    failing = "GET /client";
    touch.release();
    await activation;
    await settle();
    expect(clerk.session).toBeNull();
  },
);

test.each([null, "ticket"])(
  "a sign-in from elsewhere during a check is left alone (ticket: %s)",
  async (ticket) => {
    const old = sessions[0];
    const touch = hold(`POST /client/sessions/${old}/touch`);
    const activation = clerk.setActive({ session: old });
    await touch.reached;
    await runSessionLink(clerk, ticket, () => {});
    await vi.waitFor(() => expect(nativeSessions).toBe(sessions.join()));
    await settle();
    // The check's answer describes the server before the native SDK signs in.
    const answer = hold("GET /client");
    touch.release();
    await activation;
    await settle();
    const elsewhere = signInElsewhere();
    await vi.waitFor(() => expect(clerk.session?.id).toBe(elsewhere));
    answer.release();
    await settle();
    expect(clerk.session?.id).toBe(elsewhere);
    expect(sessions).toEqual([elsewhere]);
  },
);

// Someone signs in through the native SDK, which tells JS.
function signInElsewhere() {
  const id = `session_${++made}`;
  sessions = [id];
  nativeSessions = id;
  clientChanged();
  return id;
}

test.each([false, true])(
  "a check that outlives its session leaves the next sign-in able to sign out (updates the client: %s)",
  async (updates) => {
    includesClient = updates;
    sessions = [];
    nativeSessions = "";
    // The check's answer lists no session, and arrives after the new sign-in.
    const answer = hold("GET /client");
    dropSession();
    await answer.reached;
    const elsewhere = signInElsewhere();
    await vi.waitFor(() => expect(clerk.session?.id).toBe(elsewhere));
    answer.release();
    await settle();
    expect(clerk.session?.id).toBe(elsewhere);
    expect(clerk.client!.signedInSessions.map(({ id }) => id)).toEqual([
      elsewhere,
    ]);
    // What Settings does. Clerk ignores it when the client lists no sessions.
    await clerk.signOut();
    expect(sessions).toEqual([]);
  },
);

test("a sign-in from elsewhere as a sign-in link finishes becomes the app's session", async () => {
  await runSessionLink(clerk, null, () => {});
  await settle();
  const id = `session_${made + 1}`;
  const onEnd = vi.fn();
  // The first check after the activation.
  const answer = hold("GET /client", `POST /client/sessions/${id}/touch`);
  const link = runSessionLink(clerk, "ticket", onEnd);
  await answer.reached;
  expect(clerk.session?.id).toBe(id);
  // The link waits for this check before it starts its own.
  requests = [];
  await settle();
  expect(requests).toEqual([]);
  const elsewhere = signInElsewhere();
  await settle();
  answer.release();
  await link;
  await settle();
  expect(clerk.session?.id).toBe(elsewhere);
  expect(sessions).toEqual([elsewhere]);
  expect(onEnd).toHaveBeenCalledExactlyOnceWith(undefined);
});

test("a sign-in from elsewhere during a restore becomes the app's session", async () => {
  const onEnd = vi.fn();
  const id = await runSessionLink(clerk, "ticket", onEnd);
  await vi.waitFor(() => expect(nativeSessions).toBe(sessions.join()));
  const touch = hold(`POST /client/sessions/${id}/touch`);
  dropSession();
  await touch.reached;
  const elsewhere = signInElsewhere();
  await settle();
  touch.release();
  await settle();
  expect(clerk.session?.id).toBe(elsewhere);
  expect(await clerk.session!.getToken()).toBeTruthy();
  expect(sessions).toEqual([elsewhere]);
  expect(onEnd).toHaveBeenCalledExactlyOnceWith(undefined);
});

test.each([false, true])(
  "a restore refused because its session just ended isn't an error (sign-in elsewhere: %s)",
  async (signsIn) => {
    const onEnd = vi.fn();
    const id = await runSessionLink(clerk, "ticket", onEnd);
    await vi.waitFor(() => expect(nativeSessions).toBe(sessions.join()));
    const arrival = Promise.withResolvers<void>();
    delayed = {
      path: `POST /client/sessions/${id}/touch`,
      until: arrival.promise,
    };
    dropSession();
    await settle();
    // The server hasn't answered yet when the session ends.
    let elsewhere: string | null = null;
    if (signsIn) elsewhere = signInElsewhere();
    else {
      sessions = [];
      nativeSessions = "";
      clientChanged();
    }
    await settle();
    arrival.resolve();
    await settle();
    expect(clerk.session?.id ?? null).toBe(elsewhere);
    expect(onEnd).toHaveBeenCalledExactlyOnceWith(undefined);
  },
);

test("a restore that is always refused reports why", async () => {
  const onEnd = vi.fn();
  const id = await runSessionLink(clerk, "ticket", onEnd);
  await vi.waitFor(() => expect(nativeSessions).toBe(sessions.join()));
  failing = `POST /client/sessions/${id}/touch`;
  dropSession();
  await settle();
  expect(onEnd).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ status: 403 }),
  );
  expect(clerk.session).toBeNull();
});

test("signing out during a restore isn't undone", async () => {
  const id = sessions[0];
  const touch = hold(`POST /client/sessions/${id}/touch`);
  dropSession();
  await touch.reached;
  // The restore's activation lands while the sign-out is still on its way.
  clientChanged();
  await settle();
  const arrival = Promise.withResolvers<void>();
  delayed = { path: "DELETE /client/sessions", until: arrival.promise };
  const signedOut = clerk.signOut();
  await settle();
  touch.release();
  await settle();
  expect(clerk.session).toBeFalsy();
  arrival.resolve();
  await signedOut;
  await settle();
  expect(clerk.session).toBeNull();
  expect(sessions).toEqual([]);
});

test("a check doesn't bring back a sign-in from elsewhere that is signing out", async () => {
  sessions = [];
  nativeSessions = "";
  const answer = hold("GET /client");
  dropSession();
  await answer.reached;
  const elsewhere = signInElsewhere();
  await vi.waitFor(() => expect(clerk.session?.id).toBe(elsewhere));
  // The server still lists the session until the sign-out arrives.
  const arrival = Promise.withResolvers<void>();
  delayed = { path: "DELETE /client/sessions", until: arrival.promise };
  const signedOut = clerk.signOut();
  await settle();
  answer.release();
  await settle();
  expect(clerk.session).toBeFalsy();
  arrival.resolve();
  await signedOut;
  await settle();
  expect(clerk.session).toBeNull();
  expect(sessions).toEqual([]);
});

test("a sign-in from elsewhere is kept when the check it interrupts fails", async () => {
  sessions = [];
  nativeSessions = "";
  const answer = hold("GET /client");
  dropSession();
  await answer.reached;
  const elsewhere = signInElsewhere();
  await vi.waitFor(() => expect(clerk.session?.id).toBe(elsewhere));
  await settle();
  // The check asks again because the session changed.
  failing = "GET /client";
  answer.release();
  await settle();
  expect(clerk.session?.id).toBe(elsewhere);
  expect(sessions).toEqual([elsewhere]);
  // The first answer listed no session, but signing out still works.
  failing = null;
  await clerk.signOut();
  expect(sessions).toEqual([]);
});

test("a session from elsewhere that ends as a check activates it isn't kept", async () => {
  const id = sessions[0];
  const restore = hold(`POST /client/sessions/${id}/touch`);
  dropSession();
  await restore.reached;
  const elsewhere = signInElsewhere();
  await settle();
  const touch = hold(`POST /client/sessions/${elsewhere}/touch`);
  restore.release();
  await touch.reached;
  sessions = [];
  nativeSessions = "";
  clientChanged();
  await settle();
  failing = "GET /client";
  touch.release();
  await settle();
  expect(clerk.session).toBeNull();
});

test("a failed ticket doesn't bring the ended session back", async () => {
  const touch = hold(`POST /client/sessions/${sessions[0]}/touch`);
  const activation = clerk.setActive({ session: sessions[0] });
  await touch.reached;
  failing = "POST /client/sign_ins";
  await expect(runSessionLink(clerk, "ticket", () => {})).rejects.toThrow();
  failing = null;
  await vi.waitFor(() => expect(nativeSessions).toBe(""));
  await settle();
  touch.release();
  await activation;
  await settle();
  expect(clerk.session).toBeNull();
});

test("a check doesn't undo a sign-out that begins while it is asking", async () => {
  await runSessionLink(clerk, null, () => {});
  await settle();
  const elsewhere = `session_${made + 1}`;
  // The check on the new sign-in. Its answer lists that session.
  const answer = hold(
    "GET /client",
    `POST /client/sessions/${elsewhere}/touch`,
  );
  signInElsewhere();
  await answer.reached;
  expect(clerk.session?.id).toBe(elsewhere);
  const arrival = Promise.withResolvers<void>();
  delayed = { path: "DELETE /client/sessions", until: arrival.promise };
  const signedOut = clerk.signOut();
  requests = [];
  answer.release();
  await settle();
  expect(clerk.session).toBeFalsy();
  expect(requests.filter((request) => request.includes("touch"))).toEqual([]);
  arrival.resolve();
  await signedOut;
  await settle();
  expect(clerk.session).toBeNull();
  expect(sessions).toEqual([]);
});

test("signing in another way after a sign-out link is left alone", async () => {
  await runSessionLink(clerk, null, () => {});
  const attempt = await clerk.client!.signIn.create({
    strategy: "ticket",
    ticket: "ticket",
  });
  await clerk.setActive({ session: attempt.createdSessionId });
  await settle();
  expect(clerk.session?.id).toBe(attempt.createdSessionId);
  expect(sessions).toEqual([attempt.createdSessionId]);
});

test("a sign-out link drops a session the server already ended", async () => {
  // Nothing has told JS yet.
  sessions = [];
  nativeSessions = "";
  expect(clerk.session).toBeTruthy();
  await runSessionLink(clerk, null, () => {});
  expect(clerk.session).toBeNull();
});

test("a restore gives up only after checking its last activation", async () => {
  const onEnd = vi.fn();
  const id = await runSessionLink(clerk, "ticket", onEnd);
  await vi.waitFor(() => expect(nativeSessions).toBe(sessions.join()));
  // Every activation but the last is undone before it can be checked.
  const setActive = clerk.setActive;
  let undone = 0;
  clerk.setActive = async (options) => {
    if (undone++ < 6) return;
    await setActive(options);
  };
  try {
    dropSession();
    await vi.waitFor(() => expect(clerk.session?.id).toBe(id));
    requests = [];
    await vi.waitFor(() => expect(undone).toBe(7));
    await settle();
  } finally {
    clerk.setActive = setActive;
  }
  expect(clerk.session?.id).toBe(id);
  expect(onEnd).not.toHaveBeenCalled();
});

test("a restore that keeps being undone fails without an unchecked activation", async () => {
  const onEnd = vi.fn();
  await runSessionLink(clerk, "ticket", onEnd);
  await vi.waitFor(() => expect(nativeSessions).toBe(sessions.join()));
  const setActive = clerk.setActive;
  const undone = vi.fn(async () => {});
  clerk.setActive = undone;
  requests = [];
  try {
    dropSession();
    await vi.waitFor(() =>
      expect(onEnd).toHaveBeenCalledExactlyOnceWith(expect.any(Error)),
    );
  } finally {
    clerk.setActive = setActive;
  }
  expect(undone).toHaveBeenCalledTimes(7);
  // Two for each check, and one more check than activations.
  expect(requests.filter((request) => request === "GET /client")).toHaveLength(
    16,
  );
  expect(clerk.session).toBeNull();
});

test("a link waits for a restore that is still activating the old session", async () => {
  const touch = hold(`POST /client/sessions/${sessions[0]}/touch`);
  dropSession();
  await touch.reached;
  requests = [];
  const link = runSessionLink(clerk, "ticket", () => {});
  await settle();
  expect(requests).toEqual([]);
  touch.release();
  const created = await link;
  expect(sessions).toEqual([created]);
  expect(clerk.session?.id).toBe(created);
});

test("a failed restore is reported, and the next link still signs out", async () => {
  const onEnd = vi.fn();
  await runSessionLink(clerk, "ticket", onEnd);
  await vi.waitFor(() => expect(nativeSessions).toBe(sessions.join()));
  failing = "GET /client";
  dropSession();
  await vi.waitFor(() =>
    expect(onEnd).toHaveBeenCalledExactlyOnceWith(expect.any(Error)),
  );
  expect(clerk.session).toBeNull();
  expect(sessions).toHaveLength(1);
  failing = null;
  await runSessionLink(clerk, null, () => {});
  expect(sessions).toEqual([]);
});

test("a session the server ended isn't restored", async () => {
  const onEnd = vi.fn();
  await runSessionLink(clerk, "ticket", onEnd);
  await vi.waitFor(() => expect(nativeSessions).toBe(sessions.join()));
  sessions = [];
  clientChanged();
  await vi.waitFor(() => expect(onEnd).toHaveBeenCalledOnce());
  expect(clerk.session).toBeNull();
});

test("a sign-in link waits for the sign-out link before it", async () => {
  // The sign-out reaches Clerk late. If the sign-in went first, it would end
  // the new session too.
  const arrival = Promise.withResolvers<void>();
  delayed = { path: "DELETE /client/sessions", until: arrival.promise };
  const signedOut = runSessionLink(clerk, null, () => {});
  const signedIn = runSessionLink(clerk, "ticket", () => {});
  await settle();
  arrival.resolve();
  expect(await signedOut).toBeNull();
  const created = await signedIn;
  expect(sessions).toEqual([created]);
  expect(clerk.session?.id).toBe(created);
});
