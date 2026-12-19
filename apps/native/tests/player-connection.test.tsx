import { MountedRead } from "@/lib/mounted-read";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  PlayerConnectionProvider,
  usePlayerConnection,
} from "@/lib/player-connection";
import { ConnectionStatus } from "@/components/connection-status";

const mocks = vi.hoisted(() => ({
  socket: vi.fn(),
  auth: vi.fn(),
  user: vi.fn(),
  observation: vi.fn(),
  restart: vi.fn(),
  readiness: vi.fn(),
  state: vi.fn(),
}));
vi.mock("@clerk/expo", () => ({ useAuth: mocks.auth, useUser: mocks.user }));
vi.mock("convex/react", async (original) => ({
  ...(await original<typeof import("convex/react")>()),
  useConvexConnectionState: mocks.socket,
  useConvexAuth: mocks.readiness,
  useQuery_experimental: mocks.observation,
}));
vi.mock("@paper-pairings/core", async (original) => ({
  ...(await original<typeof import("@paper-pairings/core")>()),
  useRestartConvexAuth: () => mocks.restart,
}));
vi.mock("expo-router", () => ({ useIsFocused: () => true }));
vi.mock("@/components/unverified-viewer-actions", () => ({
  UnverifiedViewerActions: () => <button>Sign out</button>,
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
  expect(state).toMatchObject({ scope, live: false });
});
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
