import { MountedRead } from "@/lib/mounted-read";
import { getFunctionName, type FunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  PlayerConnectionProvider,
  RECHECK_MS,
  usePlayerConnection,
} from "@/lib/player-connection";
import { SessionSetup } from "@/components/session-setup";
import { SignInButton } from "@/components/sign-in-button";
import { ConnectionStatus } from "@/components/connection-status";

const mocks = vi.hoisted(() => ({
  socket: vi.fn(),
  auth: vi.fn(),
  user: vi.fn(),
  observation: vi.fn(),
  restart: vi.fn(),
  readiness: vi.fn(),
  state: vi.fn(),
  authView: vi.fn(),
  guest: vi.fn(),
  due: vi.fn(),
  needsNames: vi.fn(),
  cover: vi.fn(),
  write: vi.fn(),
}));
vi.mock("@clerk/expo", () => ({
  useAuth: mocks.auth,
  useUser: mocks.user,
  useClerk: () => ({ signOut: vi.fn() }),
}));
vi.mock("convex/react", async (original) => ({
  ...(await original<typeof import("convex/react")>()),
  useQuery: (query: FunctionReference<"query">, args: unknown) =>
    getFunctionName(query) === "users:needsPlayerNames"
      ? args === "skip"
        ? undefined
        : mocks.needsNames()
      : getFunctionName(query) === "users:signInDue"
        ? mocks.due()
        : mocks.guest(query, args),
  useMutation: () => {
    return () => {
      throw new Error("Unexpected realtime write");
    };
  },
  useConvexConnectionState: mocks.socket,
  useConvexAuth: mocks.readiness,
  useQuery_experimental: mocks.observation,
}));
vi.mock("@paper-pairings/core", async (original) => ({
  ...(await original<typeof import("@paper-pairings/core")>()),
  useRestartConvexAuth: () => mocks.restart,
}));
vi.mock("@paper-pairings/core/player-writes", () => ({
  useLivePlayerWrite: () => mocks.write,
}));
vi.mock("expo-router", () => ({ useIsFocused: () => true }));
vi.mock("@clerk/expo/native-components", () => ({ AuthView: mocks.authView }));
vi.mock("react-native-safe-area-context", async () => ({
  SafeAreaView: (await import("react-native")).View,
  useSafeAreaInsets: () => ({ top: 44, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("react-native", async (original) => ({
  ...(await original<typeof import("react-native")>()),
  AppState: { addEventListener: mocks.state },
}));
let root: Root;
let state: ReturnType<typeof usePlayerConnection>;
function Probe() {
  state = usePlayerConnection();
  return state.live ? <span>Live</span> : <ConnectionStatus />;
}
function render() {
  act(() =>
    root.render(
      <PlayerConnectionProvider>
        <Probe />
      </PlayerConnectionProvider>,
    ),
  );
}
function viewer(id: string, sessionId: string) {
  mocks.auth.mockReturnValue({
    isLoaded: true,
    isSignedIn: true,
    userId: id,
    sessionId,
  });
  mocks.user.mockReturnValue({ user: { id } });
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  mocks.state.mockReturnValue({ remove: vi.fn() });
  mocks.needsNames.mockReturnValue(false);
  // The account has something to settle, unless a test says not.
  mocks.due.mockReturnValue("new account");
  root = createRoot(document.body.appendChild(document.createElement("div")));
  mocks.socket.mockReturnValue({
    connectionCount: 1,
    isWebSocketConnected: true,
  });
  mocks.readiness.mockReturnValue({ isLoading: false, isAuthenticated: true });
  viewer("a", "original");
  mocks.observation.mockReturnValue({ status: "success", data: "a" });
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("cold auth has a bounded wait, recovery and automatic refresh", () => {
  mocks.auth.mockReturnValue({ isLoaded: false });
  mocks.observation.mockReturnValue({ status: "pending" });
  render();
  expect(state.scope).toBeNull();
  expect(mocks.observation.mock.lastCall?.[0].args).toBe("skip");
  act(() => vi.advanceTimersByTime(8000));
  expect(document.body.textContent).toContain("Check your connection");
  act(() => document.querySelector<HTMLElement>("[role=button]")!.click());
  expect(mocks.restart).toHaveBeenCalledOnce();
  viewer("a", "original");
  mocks.observation.mockReturnValue({
    status: "error",
    error: new Error("private"),
  });
  render();
  expect(document.body.textContent).not.toContain("private");
  expect(state.live).toBe(false);
  mocks.observation.mockReturnValue({ status: "success", data: "a" });
  render();
  expect(state.live).toBe(true);
});
test("a reopened socket and a foreground return both require new observations", () => {
  render();
  const scope = state.scope;
  expect(scope).toBeTruthy();
  const first = mocks.observation.mock.lastCall?.[0].args.observation;
  mocks.socket.mockReturnValue({
    connectionCount: 1,
    isWebSocketConnected: false,
  });
  mocks.observation.mockReturnValue({ status: "pending" });
  render();
  expect(state).toMatchObject({ scope, live: false, status: "offline" });
  mocks.socket.mockReturnValue({
    connectionCount: 2,
    isWebSocketConnected: true,
  });
  render();
  const next = mocks.observation.mock.lastCall?.[0].args.observation;
  expect(next).toBeGreaterThan(first);
  expect(state).toMatchObject({ scope, live: false, status: "checking" });
  mocks.observation.mockReturnValue({ status: "success", data: "a" });
  render();
  expect(state.live).toBe(true);
  const transition = mocks.state.mock.calls[0][1];
  act(() => {
    transition("inactive");
    transition("active");
  });
  expect(mocks.observation.mock.lastCall?.[0].args.observation).toBe(next);
  expect(state.live).toBe(true);
  mocks.observation.mockReturnValue({ status: "pending" });
  act(() => {
    transition("background");
    transition("inactive");
    transition("active");
  });
  expect(mocks.observation.mock.lastCall?.[0].args.observation).toBeGreaterThan(
    next,
  );
  // The screen stays up on the earlier answer until the new one arrives.
  expect(state).toMatchObject({ scope, live: true, rechecking: true });
  mocks.observation.mockReturnValue({ status: "success", data: "a" });
  render();
  act(() => vi.advanceTimersByTime(RECHECK_MS));
  expect(state).toMatchObject({ scope, live: true, rechecking: false });
});

// Sends the app to the background and back, with the new check unanswered.
function comeBack() {
  mocks.observation.mockReturnValue({ status: "pending" });
  act(() => {
    for (const [, listener] of mocks.state.mock.calls) {
      listener("background");
      listener("active");
    }
  });
}

test("an unanswered check after a foreground return ends live access, and returning again cannot extend it", () => {
  render();
  const scope = state.scope;
  comeBack();
  act(() => vi.advanceTimersByTime(RECHECK_MS - 1000));
  comeBack();
  expect(state).toMatchObject({ scope, live: true, rechecking: true });
  act(() => vi.advanceTimersByTime(1000));
  const checking = {
    scope,
    live: false,
    rechecking: false,
    status: "checking",
  };
  expect(state).toMatchObject(checking);
  comeBack();
  act(() => state.retry());
  expect(state).toMatchObject(checking);
  mocks.observation.mockReturnValue({ status: "success", data: "a" });
  render();
  expect(state).toMatchObject({ scope, live: true, rechecking: false });
  // A match earns the next return its own wait.
  comeBack();
  expect(state).toMatchObject({ scope, live: true, rechecking: true });
});

test.each([
  ["another viewer", null, "unverified"],
  ["an error", null, "failed"],
  ["a swapped session", null, "checking"],
  ["a sign-out", null, "checking"],
  ["a lost token", "kept", "checking"],
  ["a dropped socket", "kept", "offline"],
  ["a replaced socket", "kept", "checking"],
])(
  "%s during a foreground check ends live access at once",
  (reason, kept, status) => {
    render();
    const scope = kept && state.scope;
    comeBack();
    expect(state).toMatchObject({ live: true, rechecking: true });
    if (reason === "another viewer")
      mocks.observation.mockReturnValue({ status: "success", data: "b" });
    else if (reason === "an error")
      mocks.observation.mockReturnValue({
        status: "error",
        error: new Error("private"),
      });
    else if (reason === "a swapped session") viewer("a", "new-session");
    else if (reason === "a sign-out")
      mocks.auth.mockReturnValue({ isLoaded: true, isSignedIn: false });
    else if (reason === "a lost token")
      mocks.readiness.mockReturnValue({
        isAuthenticated: false,
        isLoading: false,
      });
    else
      mocks.socket.mockReturnValue({
        connectionCount: reason === "a replaced socket" ? 2 : 1,
        isWebSocketConnected: reason === "a replaced socket",
      });
    render();
    const ended = { scope, live: false, rechecking: false, status };
    expect(state).toMatchObject(ended);
    // The token or socket coming back unchanged does not restore it.
    if (!kept) return;
    mocks.readiness.mockReturnValue({
      isAuthenticated: true,
      isLoading: false,
    });
    mocks.observation.mockReturnValue({ status: "pending" });
    mocks.socket.mockReturnValue({
      connectionCount: reason === "a lost token" ? 1 : 2,
      isWebSocketConnected: true,
    });
    render();
    expect(state).toMatchObject({ ...ended, status: "checking" });
  },
);
test("mismatched Clerk user, swapped session, server refusal and sign-out all lose private scope", () => {
  render();
  const original = state.scope;
  viewer("a", "new");
  mocks.observation.mockReturnValue({ status: "pending" });
  render();
  expect(state.scope).toBeNull();
  mocks.observation.mockReturnValue({ status: "success", data: "a" });
  render();
  expect(state.scope).not.toBe(original);
  viewer("b", "other");
  mocks.user.mockReturnValue({ user: { id: "a" } });
  mocks.observation.mockReturnValue({ status: "pending" });
  render();
  expect(state.scope).toBeNull();
  expect(mocks.observation.mock.lastCall?.[0].args).toBe("skip");
  viewer("b", "other");
  mocks.observation.mockReturnValue({ status: "success", data: "a" });
  render();
  expect(state).toMatchObject({
    scope: null,
    live: false,
    status: "unverified",
  });
  mocks.observation.mockReturnValue({ status: "success", data: "b" });
  render();
  expect(state.live).toBe(true);
  mocks.auth.mockReturnValue({ isLoaded: true, isSignedIn: false });
  render();
  expect(state.scope).toBeNull();
  mocks.readiness.mockReturnValue({ isLoading: false, isAuthenticated: false });
  mocks.observation.mockReturnValue({ status: "success", data: null });
  render();
  expect(state).toMatchObject({ scope: "public", live: true, subject: null });
});

test("first socket setup becomes a clear offline state without blocking local tools", () => {
  mocks.socket.mockReturnValue({
    connectionCount: 0,
    isWebSocketConnected: false,
  });
  mocks.observation.mockReturnValue({ status: "pending" });
  render();
  expect(document.body.textContent).toContain("Connecting…");
  expect(document.body.textContent).not.toContain("Offline");
  act(() => vi.advanceTimersByTime(8000));
  expect(document.body.textContent).toContain("Reconnecting automatically");
  expect(state.scope).toBeNull();
  expect(document.body.textContent).toContain("Life Tracker still works");
});

function tap(label: string) {
  const target = [
    ...document.querySelectorAll<HTMLElement>("[role=button]"),
  ].find((el) => el.textContent === label);
  if (!target) throw new Error("Missing " + label);
  act(() => target.click());
}

test("retry after an identity mismatch requests a fresh observation and a new handshake", () => {
  mocks.observation.mockReturnValue({
    status: "success",
    data: "someone else",
  });
  render();
  const previous = mocks.observation.mock.lastCall?.[0].args.observation;
  mocks.observation.mockReturnValue({ status: "pending" });
  tap("Try again");
  expect(mocks.restart).toHaveBeenCalledOnce();
  expect(mocks.observation.mock.lastCall?.[0].args.observation).toBeGreaterThan(
    previous,
  );
  expect(state.scope).toBeNull();
});

test("the account setup query can fail without removing navigation or automatically repeating setup", () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  const show = () =>
    act(() =>
      root.render(
        <PlayerConnectionProvider>
          <span>Navigation</span>
          <SessionSetup onCover={mocks.cover} />
        </PlayerConnectionProvider>,
      ),
    );
  try {
    mocks.write.mockResolvedValue(undefined);
    mocks.guest.mockImplementation(() => {
      throw new Error("private diagnostic");
    });
    show();
    expect(document.body.textContent).toContain("Navigation");
    expect(document.body.textContent).toContain(
      "Some registrations may be missing",
    );
    expect(document.body.textContent).not.toContain("private diagnostic");
    mocks.guest.mockReturnValue(false);
    show();
    expect(mocks.write).not.toHaveBeenCalled();
    tap("Retry account setup");
    expect(mocks.write).toHaveBeenCalledOnce();
    expect(document.body.textContent).toBe("Navigation");
    mocks.guest.mockImplementation(() => {
      throw new Error("private diagnostic");
    });
    show();
    tap("Dismiss");
    expect(document.body.textContent).toBe("Navigation");
    expect(mocks.write).toHaveBeenCalledOnce();
    mocks.guest.mockReturnValue(true);
    act(() => {
      for (const [, listener] of mocks.state.mock.calls) listener("active");
    });
    expect(document.body.textContent).toContain("Retry account setup");
    expect(mocks.write).toHaveBeenCalledOnce();
    tap("Retry account setup");
    expect(mocks.write).toHaveBeenCalledTimes(2);
    expect(document.body.textContent).toBe("Navigation");
  } finally {
    quiet.mockRestore();
  }
});

test.each(["transport", "refusal"])(
  "account setup after a %s failure respects socket verification and manual retry",
  async (failure) => {
    const show = () =>
      act(async () =>
        root.render(
          <PlayerConnectionProvider>
            <SessionSetup onCover={mocks.cover} />
          </PlayerConnectionProvider>,
        ),
      );
    mocks.guest.mockReturnValue(false);
    mocks.write
      .mockRejectedValueOnce(
        failure === "transport"
          ? new Error("offline")
          : new ConvexError("Account setup refused"),
      )
      .mockResolvedValue(undefined);
    await show();
    expect(document.body.textContent).toContain("Retry account setup");
    mocks.guest.mockReturnValue(true);
    await show();
    expect(mocks.write).toHaveBeenCalledOnce();

    mocks.socket.mockReturnValue({
      connectionCount: 2,
      isWebSocketConnected: true,
    });
    mocks.observation.mockReturnValue({ status: "pending" });
    await show();
    expect(document.body.textContent).not.toContain("Retry account setup");
    expect(mocks.write).toHaveBeenCalledOnce();
    mocks.observation.mockReturnValue({ status: "success", data: "a" });
    mocks.guest.mockReturnValue(undefined);
    await show();
    expect(mocks.write).toHaveBeenCalledOnce();
    mocks.guest.mockReturnValue(true);
    await show();
    if (failure === "refusal") {
      expect(mocks.write).toHaveBeenCalledOnce();
      await act(async () => tap("Retry account setup"));
    }
    expect(mocks.write).toHaveBeenCalledTimes(2);
    expect(document.body.textContent).not.toContain("Retry account setup");
  },
);

test("a sign-in sheet render failure is private, dismissible and retryable", () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    mocks.authView.mockImplementation(() => {
      throw new Error("private diagnostic");
    });
    act(() => root.render(<SignInButton />));
    expect(mocks.authView).not.toHaveBeenCalled();
    tap("Sign in");
    expect(document.body.textContent).toContain("Couldn’t open your account");
    expect(document.body.textContent).not.toContain("private diagnostic");
    tap("Close");
    expect(document.body.textContent).not.toContain(
      "Couldn’t open your account",
    );
    tap("Sign in");
    mocks.authView.mockReturnValue(<span>Account form</span>);
    tap("Retry");
    expect(document.body.textContent).toContain("Account form");
  } finally {
    quiet.mockRestore();
  }
});

test("a viewer change offline clears the previous session before the new socket can expose data", () => {
  render();
  const first = state.scope;
  mocks.socket.mockReturnValue({
    connectionCount: 1,
    isWebSocketConnected: false,
  });
  mocks.observation.mockReturnValue({ status: "pending" });
  render();
  expect(state).toMatchObject({ live: false, scope: first });
  viewer("b", "second");
  render();
  expect(state.scope).toBeNull();
  mocks.socket.mockReturnValue({
    connectionCount: 2,
    isWebSocketConnected: true,
  });
  render();
  expect(state).toMatchObject({ live: false, scope: null });
  mocks.observation.mockReturnValue({ status: "success", data: "a" });
  render();
  expect(state).toMatchObject({
    live: false,
    scope: null,
    status: "unverified",
  });
  mocks.observation.mockReturnValue({ status: "success", data: "b" });
  render();
  expect(state).toMatchObject({ live: true, subject: "b" });
  expect(state.scope).toBeTruthy();
  expect(state.scope).not.toBe(first);
});

test("a failed token refresh offline keeps the same Clerk scope and restarts auth once when the socket returns", () => {
  render();
  const scope = state.scope;
  mocks.socket.mockReturnValue({
    connectionCount: 1,
    isWebSocketConnected: false,
  });
  mocks.observation.mockReturnValue({ status: "pending" });
  mocks.readiness.mockReturnValue({ isAuthenticated: false, isLoading: false });
  render();
  act(() => vi.advanceTimersByTime(90000));
  expect(state).toMatchObject({ scope, live: false, status: "offline" });
  expect(mocks.restart).not.toHaveBeenCalled();
  mocks.socket.mockReturnValue({
    connectionCount: 2,
    isWebSocketConnected: true,
  });
  render();
  expect(state).toMatchObject({ scope, live: false, status: "checking" });
  expect(mocks.restart).toHaveBeenCalledOnce();
  mocks.readiness.mockReturnValue({ isAuthenticated: false, isLoading: true });
  render();
  mocks.readiness.mockReturnValue({ isAuthenticated: true, isLoading: false });
  render();
  expect(state).toMatchObject({ scope, live: false, status: "checking" });
  mocks.observation.mockReturnValue({ status: "success", data: "a" });
  render();
  expect(state).toMatchObject({ scope, live: true });
  expect(mocks.restart).toHaveBeenCalledOnce();
});

test("auth recovery ends on a refused token and never transfers a retained scope to a new session", () => {
  render();
  mocks.socket.mockReturnValue({
    connectionCount: 1,
    isWebSocketConnected: false,
  });
  mocks.observation.mockReturnValue({ status: "pending" });
  mocks.readiness.mockReturnValue({ isAuthenticated: false, isLoading: false });
  render();
  act(() => vi.advanceTimersByTime(6000));
  mocks.socket.mockReturnValue({
    connectionCount: 2,
    isWebSocketConnected: true,
  });
  render();
  act(() => vi.advanceTimersByTime(8000));
  expect(state).toMatchObject({
    scope: null,
    live: false,
    status: "unverified",
  });
  expect(mocks.restart).toHaveBeenCalledOnce();
  viewer("a", "another-session");
  render();
  expect(state.scope).toBeNull();
  expect(mocks.restart).toHaveBeenCalledOnce();
});

test("a public observation still carrying the signed-out subject waits for clearAuth", () => {
  render();
  mocks.auth.mockReturnValue({ isLoaded: true, isSignedIn: false });
  mocks.readiness.mockReturnValue({ isAuthenticated: false, isLoading: false });
  render();
  expect(state).toMatchObject({ scope: null, live: false, status: "checking" });
  mocks.observation.mockReturnValue({ status: "success", data: null });
  render();
  expect(state).toMatchObject({ scope: "public", live: true, subject: null });
});

test("a recovered root cannot make a skipped seat read live before the server answers", () => {
  function show(pending: boolean, seat: string | null) {
    act(() =>
      root.render(
        <PlayerConnectionProvider>
          <MountedRead value={seat} pending={pending}>
            {(value) => (value ? <Probe /> : <span>Access ended</span>)}
          </MountedRead>
        </PlayerConnectionProvider>,
      ),
    );
  }
  show(false, "seat");
  expect(state.live).toBe(true);
  show(true, null);
  expect(state).toMatchObject({ live: false, status: "checking" });
  expect(document.body.textContent).not.toContain("Access ended");
  show(false, null);
  expect(document.body.textContent).toContain("Access ended");
});

test("token loss before socket failure preserves recovery while an identity probe is unanswered", () => {
  render();
  const scope = state.scope;
  const previous = mocks.observation.mock.lastCall?.[0].args.observation;
  mocks.readiness.mockReturnValue({ isAuthenticated: false, isLoading: false });
  mocks.observation.mockReturnValue({ status: "pending" });
  render();
  expect(mocks.observation.mock.lastCall?.[0].args.observation).toBeGreaterThan(
    previous,
  );
  act(() => vi.advanceTimersByTime(30000));
  expect(state).toMatchObject({ live: false, scope, status: "checking" });
  expect(mocks.restart).not.toHaveBeenCalled();
  mocks.socket.mockReturnValue({
    connectionCount: 1,
    isWebSocketConnected: false,
  });
  render();
  expect(state).toMatchObject({ live: false, scope, status: "offline" });
  mocks.socket.mockReturnValue({
    connectionCount: 2,
    isWebSocketConnected: true,
  });
  render();
  expect(mocks.restart).toHaveBeenCalledOnce();
  expect(state).toMatchObject({ live: false, scope, status: "checking" });
  mocks.readiness.mockReturnValue({ isAuthenticated: true, isLoading: false });
  mocks.observation.mockReturnValue({ status: "success", data: "a" });
  render();
  expect(state).toMatchObject({ live: true, scope });
});

test.each(["foreign viewer", "session change"])(
  "an unresolved token refresh loses retained access on %s",
  (reason) => {
    render();
    mocks.readiness.mockReturnValue({
      isAuthenticated: false,
      isLoading: false,
    });
    mocks.observation.mockReturnValue({ status: "pending" });
    render();
    if (reason === "foreign viewer")
      mocks.observation.mockReturnValue({ status: "success", data: "b" });
    else viewer("a", "new-session");
    render();
    expect(state).toMatchObject({ scope: null, live: false });
    mocks.socket.mockReturnValue({
      connectionCount: 1,
      isWebSocketConnected: false,
    });
    render();
    expect(state.scope).toBeNull();
  },
);

test("a surviving socket can recover after Convex clears auth, without making a stale read live", () => {
  render();
  const scope = state.scope;
  mocks.readiness.mockReturnValue({ isAuthenticated: false, isLoading: false });
  mocks.observation.mockReturnValue({ status: "pending" });
  render();
  act(() => vi.advanceTimersByTime(9000));
  act(() => document.querySelector<HTMLElement>("[role=button]")!.click());
  expect(mocks.restart).not.toHaveBeenCalled();
  mocks.observation.mockReturnValue({ status: "success", data: null });
  render();
  expect(state).toMatchObject({ scope, live: false, status: "checking" });
  expect(mocks.restart).toHaveBeenCalledOnce();
  const probe = mocks.observation.mock.lastCall?.[0].args.observation;
  mocks.readiness.mockReturnValue({ isAuthenticated: false, isLoading: true });
  render();
  act(() => vi.advanceTimersByTime(7000));
  expect(state).toMatchObject({ scope, live: false });
  mocks.readiness.mockReturnValue({ isAuthenticated: true, isLoading: false });
  mocks.observation.mockReturnValue({ status: "pending" });
  render();
  expect(mocks.observation.mock.lastCall?.[0].args.observation).toBeGreaterThan(
    probe,
  );
  expect(state).toMatchObject({ scope, live: false });
  mocks.observation.mockReturnValue({ status: "success", data: "a" });
  render();
  act(() => vi.advanceTimersByTime(8000));
  expect(state).toMatchObject({ scope, live: true });
  expect(mocks.restart).toHaveBeenCalledOnce();
});

test.each(["timeout", "foreign viewer", "session change", "sign-out"])(
  "same-socket recovery drops retained work on %s",
  (reason) => {
    render();
    const scope = state.scope;
    mocks.readiness.mockReturnValue({
      isAuthenticated: false,
      isLoading: false,
    });
    mocks.observation.mockReturnValue({ status: "success", data: null });
    render();
    expect(state).toMatchObject({ scope, live: false });
    act(() => vi.advanceTimersByTime(7000));
    if (reason === "timeout") {
      act(() => vi.advanceTimersByTime(1000));
      expect(state.status).toBe("unverified");
    } else if (reason === "foreign viewer") {
      mocks.observation.mockReturnValue({ status: "success", data: "b" });
    } else if (reason === "session change") viewer("a", "new-session");
    else {
      mocks.auth.mockReturnValue({ isLoaded: true, isSignedIn: false });
      mocks.observation.mockReturnValue({ status: "pending" });
    }
    render();
    expect(state).toMatchObject({ scope: null, live: false });
    expect(mocks.restart).toHaveBeenCalledOnce();
  },
);

test("an interrupted same-socket recovery gets a fresh deadline on the new socket", () => {
  render();
  const scope = state.scope;
  mocks.readiness.mockReturnValue({ isAuthenticated: false, isLoading: false });
  mocks.observation.mockReturnValue({ status: "success", data: null });
  render();
  act(() => vi.advanceTimersByTime(7000));
  expect(mocks.restart).toHaveBeenCalledOnce();
  mocks.socket.mockReturnValue({
    connectionCount: 1,
    isWebSocketConnected: false,
  });
  mocks.observation.mockReturnValue({ status: "pending" });
  render();
  act(() => vi.advanceTimersByTime(9000));
  expect(state).toMatchObject({ scope, live: false, status: "offline" });
  mocks.socket.mockReturnValue({
    connectionCount: 2,
    isWebSocketConnected: true,
  });
  render();
  act(() => vi.advanceTimersByTime(7000));
  expect(mocks.restart).toHaveBeenCalledTimes(2);
  expect(state).toMatchObject({ scope, live: false, status: "checking" });
  mocks.readiness.mockReturnValue({ isAuthenticated: true, isLoading: false });
  mocks.observation.mockReturnValue({ status: "success", data: "a" });
  render();
  expect(state).toMatchObject({ scope, live: true });
});

test.each([false, true])(
  "socket replacements share one final deadline (original attempt %s)",
  (original) => {
    render();
    const scope = state.scope;
    mocks.readiness.mockReturnValue({
      isAuthenticated: false,
      isLoading: false,
    });
    if (original) {
      mocks.observation.mockReturnValue({ status: "success", data: null });
      render();
      expect(mocks.restart).toHaveBeenCalledOnce();
      expect(state).toMatchObject({ scope, live: false, status: "checking" });
    }
    mocks.observation.mockReturnValue({ status: "pending" });
    for (const connectionCount of [2, 3, 4, 5]) {
      mocks.socket.mockReturnValue({
        connectionCount: connectionCount - 1,
        isWebSocketConnected: false,
      });
      render();
      mocks.socket.mockReturnValue({
        connectionCount,
        isWebSocketConnected: true,
      });
      render();
      expect(state).toMatchObject({ scope, live: false, status: "checking" });
      act(() => vi.advanceTimersByTime(2000));
    }
    expect(mocks.restart).toHaveBeenCalledTimes(original ? 2 : 1);
    expect(state).toMatchObject({
      scope: null,
      live: false,
      status: "unverified",
    });
    mocks.socket.mockReturnValue({
      connectionCount: 6,
      isWebSocketConnected: true,
    });
    render();
    expect(mocks.restart).toHaveBeenCalledTimes(original ? 2 : 1);
    expect(state.scope).toBeNull();
  },
);

test("a transient authenticated verdict cannot renew recovery before a matching subject", () => {
  render();
  const scope = state.scope;
  mocks.readiness.mockReturnValue({ isAuthenticated: false, isLoading: false });
  mocks.observation.mockReturnValue({ status: "success", data: null });
  render();
  act(() => vi.advanceTimersByTime(4000));
  mocks.readiness.mockReturnValue({ isAuthenticated: true, isLoading: false });
  mocks.observation.mockReturnValue({ status: "pending" });
  render();
  expect(state).toMatchObject({ scope, live: false });
  act(() => vi.advanceTimersByTime(3000));
  mocks.readiness.mockReturnValue({ isAuthenticated: false, isLoading: false });
  mocks.observation.mockReturnValue({ status: "success", data: null });
  render();
  act(() => vi.advanceTimersByTime(1000));
  expect(mocks.restart).toHaveBeenCalledOnce();
  expect(state).toMatchObject({ scope: null, live: false });
});

test("a final recovery can expire while offline and only a matching observation restores its budget", () => {
  render();
  const scope = state.scope;
  mocks.readiness.mockReturnValue({ isAuthenticated: false, isLoading: false });
  mocks.observation.mockReturnValue({ status: "pending" });
  mocks.socket.mockReturnValue({
    connectionCount: 2,
    isWebSocketConnected: true,
  });
  render();
  act(() => vi.advanceTimersByTime(7000));
  mocks.socket.mockReturnValue({
    connectionCount: 2,
    isWebSocketConnected: false,
  });
  render();
  expect(state).toMatchObject({ scope, live: false, status: "offline" });
  act(() => vi.advanceTimersByTime(1000));
  expect(state).toMatchObject({ scope: null, live: false, status: "offline" });
  mocks.socket.mockReturnValue({
    connectionCount: 3,
    isWebSocketConnected: true,
  });
  render();
  expect(mocks.restart).toHaveBeenCalledOnce();
  mocks.readiness.mockReturnValue({ isAuthenticated: true, isLoading: false });
  render();
  expect(state.scope).toBeNull();
  mocks.observation.mockReturnValue({ status: "success", data: "a" });
  render();
  expect(state).toMatchObject({ scope, live: true });
  mocks.readiness.mockReturnValue({ isAuthenticated: false, isLoading: false });
  mocks.socket.mockReturnValue({
    connectionCount: 4,
    isWebSocketConnected: true,
  });
  mocks.observation.mockReturnValue({ status: "pending" });
  render();
  expect(mocks.restart).toHaveBeenCalledTimes(2);
  expect(state).toMatchObject({ scope, live: false, status: "checking" });
});

test("account setup covers the app until names are saved, keeps its draft offline and holds back the sign-in", async () => {
  const show = () =>
    act(async () =>
      root.render(
        <PlayerConnectionProvider>
          <SessionSetup onCover={mocks.cover} />
        </PlayerConnectionProvider>,
      ),
    );
  const input = (label: string) =>
    document.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
  const type = (label: string, value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input(label), value);
      input(label).dispatchEvent(new Event("input", { bubbles: true }));
    });
  mocks.user.mockReturnValue({
    user: { id: "a", firstName: "Jane", lastName: "Doe" },
  });
  mocks.guest.mockReturnValue(false);
  mocks.needsNames.mockReturnValue(true);
  mocks.write.mockResolvedValue("user");
  await show();
  expect(document.body.textContent).toContain("Choose your player name");
  expect(mocks.cover).toHaveBeenLastCalledWith(true);
  expect(input("First name").value).toBe("Jane");

  tap("Continue");
  expect(document.body.textContent).toContain("Choose a username.");
  expect(document.body.textContent).toContain(
    "Choose how you want to be listed.",
  );
  expect(mocks.write).not.toHaveBeenCalled();

  type("Username", "Nightfall");
  mocks.socket.mockReturnValue({
    connectionCount: 1,
    isWebSocketConnected: false,
  });
  await show();
  expect(input("Username").value).toBe("Nightfall");
  expect(document.body.textContent).toContain("Reconnect to save.");
  mocks.socket.mockReturnValue({
    connectionCount: 1,
    isWebSocketConnected: true,
  });
  await show();

  act(() =>
    document
      .querySelector<HTMLElement>('[role=radio][aria-label^="Username"]')!
      .click(),
  );
  await act(async () => tap("Continue"));
  expect(getFunctionName(mocks.write.mock.calls[0][0])).toBe(
    "users:savePlayerNames",
  );
  expect(mocks.write.mock.calls[0][1]).toEqual({
    username: "Nightfall",
    firstName: "Jane",
    lastName: "Doe",
    listedAs: "username",
  });
  expect(mocks.write).toHaveBeenCalledOnce();
  mocks.needsNames.mockReturnValue(false);
  await show();
  expect(getFunctionName(mocks.write.mock.calls[1][0])).toBe("users:upsertMe");
  expect(mocks.cover).toHaveBeenLastCalledWith(false);
  expect(document.body.textContent).toBe("");
});

test("a failed check cannot dismiss account setup, but never locks out a player who has names", () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  const show = () =>
    act(() =>
      root.render(
        <PlayerConnectionProvider>
          <SessionSetup onCover={mocks.cover} />
        </PlayerConnectionProvider>,
      ),
    );
  const fail = () => {
    throw new Error("private diagnostic");
  };
  const text = () => document.body.textContent;
  try {
    mocks.write.mockResolvedValue(undefined);
    mocks.guest.mockImplementation(fail);
    mocks.needsNames.mockReturnValue(true);
    show();
    expect(text()).toContain("Choose your player name");
    expect(text()).not.toContain("Dismiss");

    mocks.needsNames.mockImplementation(fail);
    show();
    expect(text()).toContain("Couldn’t load your account");
    expect(text()).toContain("Sign out");
    expect(text()).not.toContain("Dismiss");
    expect(text()).not.toContain("private diagnostic");
    expect(mocks.cover).toHaveBeenLastCalledWith(true);

    // Covered throughout: failed, waiting for an answer, then setup due.
    mocks.guest.mockReturnValue(false);
    mocks.needsNames.mockReturnValue(undefined);
    tap("Try again");
    expect(text()).toContain("Trying again…");
    expect(text()).toContain("Sign out");
    expect(mocks.cover).toHaveBeenLastCalledWith(true);
    mocks.needsNames.mockReturnValue(true);
    show();
    expect(text()).toContain("Choose your player name");
    expect(mocks.cover).toHaveBeenLastCalledWith(true);
    expect(mocks.write).not.toHaveBeenCalled();

    mocks.needsNames.mockReturnValue(false);
    show();
    expect(mocks.cover).toHaveBeenLastCalledWith(false);
    expect(mocks.write).toHaveBeenCalledOnce();
    expect(text()).toBe("");

    mocks.needsNames.mockImplementation(fail);
    show();
    expect(text()).toContain("Dismiss");
    expect(text()).not.toContain("Couldn’t load your account");
    expect(mocks.cover).toHaveBeenLastCalledWith(false);
  } finally {
    quiet.mockRestore();
  }
});

test("the connection keeps its value until something in it changes", () => {
  render();
  const first = state;
  render();
  expect(state).toBe(first);
  mocks.socket.mockReturnValue({
    connectionCount: 1,
    isWebSocketConnected: false,
  });
  render();
  expect(state).not.toBe(first);
  expect(state.status).toBe("offline");
});
