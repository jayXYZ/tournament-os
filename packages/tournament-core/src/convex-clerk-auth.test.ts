// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { useConvexAuth } from "convex/react";
import { test, expect, vi } from "vitest";
import { ConvexClerkAuthProvider, usePlayerToken } from "./convex-clerk-auth";

test("a direct Clerk account switch never renders the previous Convex verdict for the new account", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const verdicts: Array<(authenticated: boolean) => void> = [];
  const client = {
    setAuth: vi.fn(
      (_fetch: unknown, verdict: (authenticated: boolean) => void) => {
        verdicts.push(verdict);
      },
    ),
    clearAuth: vi.fn(),
  };
  let userId = "first";
  const useAuth = () => {
    const account = userId;
    return {
      userId: account,
      isLoaded: true,
      isSignedIn: true,
      getToken: async () => account,
      orgId: null,
      orgRole: null,
      sessionClaims: null,
    };
  };
  const rendered: string[] = [];
  let token!: () => Promise<string | null>;
  function Probe() {
    const { isAuthenticated } = useConvexAuth();
    token = usePlayerToken();
    if (isAuthenticated) rendered.push(userId);
    return null;
  }
  const render = () =>
    act(() =>
      root.render(
        createElement(ConvexClerkAuthProvider, {
          client,
          useAuth,
          children: createElement(Probe),
        }),
      ),
    );
  try {
    render();
    act(() => verdicts[0](true));
    expect(rendered.at(-1)).toBe("first");
    userId = "second";
    render();
    act(() => verdicts[0](true));
    expect(rendered).not.toContain("second");
    act(() => verdicts.at(-1)!(true));
    expect(rendered.at(-1)).toBe("second");
    expect(await token()).toBe("second");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

test("late session claims restart Convex with the same token selection as player writes", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const getToken = vi.fn(
    async ({ template }: { template?: string }) => template ?? "session",
  );
  let aud: unknown;
  const useAuth = () => ({
    userId: "player",
    isLoaded: true,
    isSignedIn: true,
    getToken,
    orgId: null,
    orgRole: null,
    sessionClaims: aud ? { aud } : null,
  });
  const client = {
    setAuth: vi.fn(
      (
        _fetch: (options: {
          forceRefreshToken: boolean;
        }) => Promise<string | null>,
      ) => {},
    ),
    clearAuth: vi.fn(),
  };
  let playerToken!: () => Promise<string | null>;
  function Probe() {
    playerToken = usePlayerToken();
    return null;
  }
  const render = () =>
    act(() =>
      root.render(
        createElement(ConvexClerkAuthProvider, {
          client,
          useAuth,
          children: createElement(Probe),
        }),
      ),
    );
  const fetchToken = () =>
    client.setAuth.mock.calls.at(-1)![0]({ forceRefreshToken: true });
  try {
    render();
    expect(await fetchToken()).toBe("convex");
    expect(await playerToken()).toBe("convex");
    aud = "convex";
    render();
    expect(await fetchToken()).toBe("session");
    expect(getToken).toHaveBeenLastCalledWith({ skipCache: true });
    expect(await playerToken()).toBe("session");
    aud = ["other", "convex"];
    render();
    expect(await fetchToken()).toBe("session");
    expect(client.setAuth).toHaveBeenCalledTimes(2);
    aud = "other";
    render();
    expect(await fetchToken()).toBe("convex");
    expect(getToken).toHaveBeenLastCalledWith({
      template: "convex",
      skipCache: true,
    });
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

test("a new getToken on every render leaves the player token alone", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  let session = "first";
  const useAuth = () => ({
    userId: "player",
    isLoaded: true,
    isSignedIn: true,
    // Clerk reads the live session when it is called.
    getToken: async () => session,
    orgId: null,
    orgRole: null,
    sessionClaims: null,
  });
  const client = { setAuth: vi.fn(), clearAuth: vi.fn() };
  const tokens = new Set<() => Promise<string | null>>();
  let renders = 0;
  function Probe() {
    renders++;
    tokens.add(usePlayerToken());
    return null;
  }
  const children = createElement(Probe);
  const render = () =>
    act(() =>
      root.render(
        createElement(ConvexClerkAuthProvider, { client, useAuth, children }),
      ),
    );
  try {
    render();
    const settled = renders;
    render();
    render();
    expect(renders).toBe(settled);
    expect(tokens.size).toBe(1);
    session = "second";
    expect(await [...tokens][0]()).toBe("second");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
