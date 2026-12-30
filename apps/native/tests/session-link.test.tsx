import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import DevSessionLink from "@/app/dev/[action]";

// The dev session link's screen: when it closes and what it shows. The Clerk
// calls behind it are covered in session-link-clerk.test.tsx.

const mocks = vi.hoisted(() => ({
  params: {} as { action: string; ticket?: string },
  sessionId: "old" as string | null,
  connection: { live: true, status: "live" },
  subject: "user" as string | null,
  navigation: { getState: vi.fn(), canGoBack: vi.fn(), dispatch: vi.fn() },
  router: { replace: vi.fn() },
  run: vi.fn(),
  clerk: { signOut: vi.fn() },
}));
vi.mock("@clerk/expo", () => ({
  isClerkAPIResponseError: () => false,
  useAuth: () => ({ isLoaded: true, sessionId: mocks.sessionId }),
  useClerk: () => mocks.clerk,
}));
vi.mock("expo-router", () => ({
  Redirect: ({ href }: { href: string }) => <span>Redirect {href}</span>,
  useLocalSearchParams: () => mocks.params,
  useNavigation: () => mocks.navigation,
  useRouter: () => mocks.router,
}));
vi.mock("@/lib/player-connection", () => ({
  usePlayerConnection: () => ({
    ...mocks.connection,
    subject: mocks.subject,
    retry: vi.fn(),
  }),
}));
vi.mock("@/lib/dev-session", () => ({ runSessionLink: mocks.run }));
vi.mock("react-native-safe-area-context", async () => ({
  SafeAreaView: (await import("react-native")).View,
}));

let root: Root;
const render = () => act(async () => root.render(<DevSessionLink />));
const closed = () => mocks.navigation.dispatch.mock.calls.length;
const text = () => document.body.textContent;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("__DEV__", true);
  vi.resetAllMocks();
  mocks.navigation.getState.mockReturnValue({ key: "stack" });
  mocks.navigation.canGoBack.mockReturnValue(true);
  mocks.params = { action: "sign-in", ticket: "secret" };
  mocks.sessionId = "old";
  mocks.subject = "user";
  mocks.connection = { live: true, status: "live" };
  mocks.run.mockResolvedValue("new");
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

test("sign-in closes only once the server answers for the new session", async () => {
  // Still live for the previous session.
  await render();
  expect(mocks.run).toHaveBeenCalledExactlyOnceWith(
    mocks.clerk,
    "secret",
    expect.any(Function),
  );
  expect(closed()).toBe(0);

  mocks.sessionId = "new";
  mocks.connection = { live: false, status: "checking" };
  await render();
  expect(closed()).toBe(0);
  expect(text()).toContain("Checking the new session");

  mocks.connection = { live: true, status: "live" };
  await render();
  expect(mocks.navigation.dispatch.mock.calls).toEqual([
    [{ type: "POP", payload: { count: 1 }, target: "stack" }],
  ]);
  expect(mocks.run).toHaveBeenCalledOnce();
  expect(text()).not.toContain("secret");
});

test("a session the server can't confirm stays on screen with a way out", async () => {
  mocks.sessionId = "new";
  mocks.connection = { live: false, status: "unverified" };
  await render();
  expect(closed()).toBe(0);
  expect(text()).toContain("the server couldn’t confirm the session");
  expect(text()).toContain("Try again");
  expect(text()).toContain("Sign out");
  mocks.connection = { live: true, status: "live" };
  await render();
  expect(closed()).toBe(1);
});

test("signing out from that screen goes through the link", async () => {
  mocks.sessionId = "new";
  mocks.connection = { live: false, status: "unverified" };
  await render();
  const signOut = [
    ...document.querySelectorAll<HTMLElement>("[role=button]"),
  ].find((button) => button.textContent === "Sign out")!;
  await act(async () => signOut.click());
  expect(mocks.run).toHaveBeenLastCalledWith(
    mocks.clerk,
    null,
    expect.any(Function),
  );
  expect(mocks.clerk.signOut).not.toHaveBeenCalled();
});

test("a waiting sign-in closes when its session is signed out or replaced", async () => {
  mocks.connection = { live: false, status: "checking" };
  await render();
  expect(closed()).toBe(0);
  await act(async () => mocks.run.mock.calls[0][2]());
  expect(closed()).toBe(1);
});

test("a session that ends before the link reports it still closes the screen", async () => {
  mocks.connection = { live: false, status: "checking" };
  mocks.run.mockImplementation(async (_clerk, _ticket, onEnd) => {
    onEnd();
    return "new";
  });
  await render();
  expect(closed()).toBe(1);
});

test("a restore that fails before the link reports its session shows why", async () => {
  mocks.run.mockImplementation(async (_clerk, _ticket, onEnd) => {
    onEnd(new Error("offline"));
    return "new";
  });
  await render();
  expect(text()).toBe("Session link failed: offline");
  expect(closed()).toBe(0);
});

test("a second ticket clears the first one's failure", async () => {
  mocks.run.mockRejectedValueOnce(new Error("expired"));
  await render();
  expect(text()).toContain("expired");
  mocks.params = { action: "sign-in", ticket: "second" };
  mocks.run.mockReturnValueOnce(new Promise(() => {}));
  await render();
  expect(text()).toBe("Working…");
});

test("a dropped session offers no recovery while it is being restored", async () => {
  mocks.sessionId = null;
  mocks.subject = null;
  mocks.connection = { live: false, status: "failed" };
  await render();
  expect(closed()).toBe(0);
  expect(text()).toBe("Checking the new session…");
});

test("a session that couldn't be restored says why and stays", async () => {
  mocks.connection = { live: false, status: "checking" };
  await render();
  mocks.sessionId = null;
  mocks.subject = null;
  mocks.connection = { live: true, status: "live" };
  await act(async () => mocks.run.mock.calls[0][2](new Error("offline")));
  expect(text()).toBe("Session link failed: offline");
  expect(closed()).toBe(0);
});

test("a session Clerk wants more from doesn't count as confirmed", async () => {
  // The connection is live for the public, not for this account.
  mocks.sessionId = "new";
  mocks.subject = null;
  await render();
  expect(closed()).toBe(0);
});

test("a second ticket on the same screen ignores the first one's outcome", async () => {
  const first = Promise.withResolvers<string>();
  mocks.run.mockReturnValueOnce(first.promise);
  await render();
  mocks.params = { action: "sign-in", ticket: "second" };
  await render();
  mocks.sessionId = "first";
  await act(async () => first.resolve("first"));
  await act(async () => mocks.run.mock.calls[0][2]());
  expect(closed()).toBe(0);
  mocks.sessionId = "new";
  await render();
  expect(closed()).toBe(1);
});

test("sign-out closes without waiting, and home replaces a link with nothing under it", async () => {
  mocks.params = { action: "sign-out" };
  mocks.run.mockResolvedValue(null);
  mocks.navigation.canGoBack.mockReturnValue(false);
  await render();
  expect(mocks.run.mock.calls[0][1]).toBeNull();
  expect(mocks.router.replace).toHaveBeenCalledExactlyOnceWith("/");
});

test("a failed link says so and never shows its ticket", async () => {
  mocks.run.mockRejectedValue(new Error("Sign-in stopped at status x."));
  await render();
  expect(text()).toBe("Session link failed: Sign-in stopped at status x.");
  expect(closed()).toBe(0);
});

test("a release build redirects home and touches no session", async () => {
  vi.stubGlobal("__DEV__", false);
  await render();
  expect(text()).toBe("Redirect /");
  expect(mocks.run).not.toHaveBeenCalled();
});
