// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { reviewAfter } from "@paper-pairings/shared/decklist-coverage";
import { getFunctionName } from "convex/server";
import { api } from "@paper-pairings/backend/convex/_generated/api";

import type { Id } from "@paper-pairings/backend/convex/_generated/dataModel";

const mocks = vi.hoisted(() => ({
  useConvexAuth: vi.fn(),
  useQuery: vi.fn(),
  usePaginatedQuery: vi.fn(),
  useMutation: vi.fn(),
}));

vi.mock("convex/react", () => mocks);
vi.mock("./use-stable-query", () => ({ useStableQuery: mocks.useQuery }));

import {
  useAuthedQueryArgs,
  useConvexAuthReadiness,
  viewerAuthGate,
} from "./auth-readiness";
import {
  useEventPages,
  useMyBadge,
  useMyBadgeRefundFlag,
  useMyDecklist,
  useMyDecklistStatus,
  useStaffDecklist,
  useMyRefundFlag,
  useMyRegistration,
  useMyTournaments,
} from "./hooks";

// What useConvexAuth reports in each token-lag state. Clerk-loading and
// Clerk-signed-in-with-Convex-still-validating are indistinguishable to
// consumers — both must read as "no trustworthy answer yet", never as signed
// out or as data.
const authStates = {
  clerkLoading: { isLoading: true, isAuthenticated: false },
  clerkSignedOut: { isLoading: false, isAuthenticated: false },
  clerkSignedInConvexPending: { isLoading: true, isAuthenticated: false },
  bothReady: { isLoading: false, isAuthenticated: true },
} as const;

const tournamentId = "t1" as Id<"tournaments">;
const conventionId = "c1" as Id<"conventions">;

beforeEach(() => {
  mocks.useConvexAuth.mockReset();
  mocks.useQuery.mockReset().mockReturnValue(undefined);
});

describe("useConvexAuthReadiness", () => {
  it.each([
    ["clerkLoading", "pending"],
    ["clerkSignedOut", "unauthenticated"],
    ["bothReady", "ready"],
  ] as const)("%s → %s", (state, readiness) => {
    mocks.useConvexAuth.mockReturnValue(authStates[state]);
    expect(useConvexAuthReadiness()).toBe(readiness);
  });
});

describe("useAuthedQueryArgs", () => {
  it.each([["clerkLoading"], ["clerkSignedOut"]] as const)(
    "returns 'skip' while %s",
    (state) => {
      mocks.useConvexAuth.mockReturnValue(authStates[state]);
      expect(useAuthedQueryArgs({ tournamentId })).toBe("skip");
    },
  );

  it("passes args through once Clerk and Convex are both ready", () => {
    mocks.useConvexAuth.mockReturnValue(authStates.bothReady);
    expect(useAuthedQueryArgs({ tournamentId })).toEqual({ tournamentId });
  });

  it("still skips when the caller's own preconditions are unmet", () => {
    mocks.useConvexAuth.mockReturnValue(authStates.bothReady);
    expect(useAuthedQueryArgs(null)).toBe("skip");
  });
});

describe("viewerAuthGate", () => {
  const user = {};
  it.each([
    // Nothing is trustworthy until both the provider and Convex settle.
    [{ user: null, loading: true }, "pending", false, "pending"],
    [{ user, loading: true }, "ready", false, "pending"],
    [{ user, loading: false }, "pending", false, "pending"],
    [{ user: null, loading: false }, "pending", false, "pending"],
    [{ user: null, loading: false }, "unauthenticated", false, "signedOut"],
    // A provider user on a signed-out verdict: Convex may still be
    // validating a token issued in place, so wait out the grace…
    [{ user, loading: false }, "unauthenticated", false, "pending"],
    // …then read it as unverified, never as signed out: authed queries would
    // skip forever, and the live provider session means sign-in is not the
    // way out — a handshake restart or sign-out is.
    [{ user, loading: false }, "unauthenticated", true, "unverified"],
    // Signing out: the provider dropped the user before Convex caught up.
    [{ user: null, loading: false }, "ready", false, "signedOut"],
    [{ user, loading: false }, "ready", false, "ready"],
  ] as const)(
    "%o with Convex %s (overdue: %s) → %s",
    (appAuth, readiness, validationOverdue, gate) => {
      expect(viewerAuthGate(appAuth, readiness, { validationOverdue })).toBe(
        gate,
      );
    },
  );
});

// The hooks are thin adapters over useQuery; what matters is which args they
// hand it — 'skip' keeps the result `undefined` (loading), so a skipped
// identity query can never be misread as "not registered" / "no data".
function lastQueryCall() {
  const call = mocks.useQuery.mock.calls.at(-1);
  if (!call) throw new Error("useQuery was not called");
  return { name: getFunctionName(call[0]), args: call[1] };
}

it("Load more reaches a name match beyond the first 150 events", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const loadMore = vi.fn();
  let nextPage: () => void;
  function Probe() {
    const page = useEventPages(api.tournaments.lifecycle.listPublic, {
      today: 1,
      q: "EVENT 151",
    });
    nextPage = page.loadMore;
    return page.results[0]?.name ?? page.status;
  }
  try {
    for (let i = 0; i < 6; i++) {
      mocks.usePaginatedQuery.mockReturnValue({
        results: [],
        status: "CanLoadMore",
        loadMore: (size: number) => loadMore(size),
      });
      act(() => root.render(createElement(Probe)));
    }
    expect(loadMore).toHaveBeenCalledTimes(5);
    expect(container.textContent).toBe("CanLoadMore");
    mocks.usePaginatedQuery.mockReturnValue({
      results: [{ name: "Event 151" }],
      status: "Exhausted",
      loadMore,
    });
    act(() => nextPage());
    expect(loadMore).toHaveBeenCalledTimes(6);
    expect(loadMore).toHaveBeenLastCalledWith(25);
    expect(container.textContent).toBe("Event 151");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

describe("identity query hooks", () => {
  it("useMyRegistration stays loading through the token-lag window", () => {
    mocks.useConvexAuth.mockReturnValue(authStates.clerkSignedInConvexPending);
    expect(useMyRegistration(tournamentId)).toBeUndefined();
    expect(lastQueryCall()).toEqual({
      name: "tournaments/registrations:getMyRegistration",
      args: "skip",
    });
  });

  it("useMyRegistration subscribes once auth is ready", () => {
    mocks.useConvexAuth.mockReturnValue(authStates.bothReady);
    useMyRegistration(tournamentId);
    expect(lastQueryCall()).toEqual({
      name: "tournaments/registrations:getMyRegistration",
      args: { tournamentId },
    });
  });

  it("useMyTournaments skips for null filters", () => {
    mocks.useConvexAuth.mockReturnValue(authStates.bothReady);
    mocks.usePaginatedQuery.mockReturnValue({
      results: [],
      status: "LoadingFirstPage",
      loadMore: vi.fn(),
    });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const root = createRoot(document.createElement("div"));
    const Probe = () => useMyTournaments(null).status;
    try {
      act(() => root.render(createElement(Probe)));
      expect(mocks.usePaginatedQuery.mock.calls.at(-1)?.[1]).toBe("skip");
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  });

  it("useMyTournaments waits for auth and follows empty windows", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    const root = createRoot(container);
    const loadMore = vi.fn();
    let nextPage: () => void;
    const Probe = () => {
      const page = useMyTournaments();
      nextPage = page.loadMore;
      return page.status;
    };
    try {
      mocks.useConvexAuth.mockReturnValue(authStates.clerkLoading);
      mocks.usePaginatedQuery.mockReturnValue({
        results: [],
        status: "LoadingFirstPage",
        loadMore,
      });
      act(() => root.render(createElement(Probe)));
      const [query, args] = mocks.usePaginatedQuery.mock.calls.at(-1)!;
      expect(getFunctionName(query)).toBe(
        "tournaments/registrations:listMyTournaments",
      );
      expect(args).toBe("skip");
      mocks.useConvexAuth.mockReturnValue(authStates.bothReady);
      mocks.usePaginatedQuery.mockReturnValue({
        results: [],
        status: "CanLoadMore",
        loadMore,
      });
      act(() => root.render(createElement(Probe)));
      expect(mocks.usePaginatedQuery.mock.calls.at(-1)?.[1]).toEqual({});
      expect(loadMore).toHaveBeenCalledWith(25);
      mocks.usePaginatedQuery.mockReturnValue({
        results: [{}],
        status: "CanLoadMore",
        loadMore,
      });
      act(() => root.render(createElement(Probe)));
      expect(loadMore).toHaveBeenCalledTimes(1);
      // A sparse search stops looking ahead without losing the
      // continuation or reporting an exhausted list.
      for (let i = 0; i < 6; i++) {
        mocks.usePaginatedQuery.mockReturnValue({
          results: [],
          status: "CanLoadMore",
          loadMore: () => loadMore(25),
        });
        act(() => root.render(createElement(Probe)));
      }
      expect(loadMore).toHaveBeenCalledTimes(5);
      expect(container.textContent).toBe("CanLoadMore");
      // Load more from a nonempty list, followed by a page with no hits.
      mocks.usePaginatedQuery.mockReturnValue({
        results: [{}],
        status: "CanLoadMore",
        loadMore,
      });
      act(() => root.render(createElement(Probe)));
      mocks.usePaginatedQuery.mockReturnValue({
        results: [{}],
        status: "LoadingMore",
        loadMore,
      });
      act(() => nextPage());
      expect(loadMore).toHaveBeenCalledTimes(6);
      mocks.usePaginatedQuery.mockReturnValue({
        results: [{}],
        status: "CanLoadMore",
        loadMore,
      });
      act(() => root.render(createElement(Probe)));
      expect(loadMore).toHaveBeenCalledTimes(7);
      expect(container.textContent).toBe("LoadingMore");
      mocks.usePaginatedQuery.mockReturnValue({
        results: [{}, {}],
        status: "CanLoadMore",
        loadMore,
      });
      act(() => root.render(createElement(Probe)));
      expect(loadMore).toHaveBeenCalledTimes(7);
      expect(container.textContent).toBe("CanLoadMore");
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  });

  it("useMyDecklist skips without a tournament id even when ready", () => {
    mocks.useConvexAuth.mockReturnValue(authStates.bothReady);
    useMyDecklist(null, 123);
    expect(lastQueryCall()).toEqual({
      name: "tournaments/decklists:getMyDecklist",
      args: "skip",
    });
  });

  it.each(["player", "staff"])(
    "keeps %s query arguments stable through the deadline and rechecks at nine days",
    (role) => {
      mocks.useConvexAuth.mockReturnValue(authStates.bothReady);
      const updatedAt = 60000;
      const deadline = updatedAt + 120000;
      const read = (clock: number) => {
        mocks.useQuery
          .mockReturnValueOnce({ updatedAt })
          .mockReturnValueOnce({ submissionOpen: true, deadline });
        return role === "player"
          ? useMyDecklist(tournamentId, clock)
          : useStaffDecklist("r1" as Id<"tournamentRegistrations">, clock);
      };
      expect(read(deadline - 60000)?.submissionOpen).toBe(true);
      const subscription = lastQueryCall();
      expect(read(deadline)?.submissionOpen).toBe(false);
      expect(lastQueryCall()).toEqual(subscription);
      read(updatedAt + reviewAfter - 1);
      expect(lastQueryCall()).toEqual(subscription);
      read(updatedAt + reviewAfter);
      expect(lastQueryCall().args).toMatchObject({
        now: updatedAt + reviewAfter,
      });
    },
  );

  it("a deadline-free subscription follows new exports and the nine-day boundary", () => {
    mocks.useConvexAuth.mockReturnValue(authStates.bothReady);
    const read = (clock: number, updatedAt: number) => {
      mocks.useQuery
        .mockReturnValueOnce({ updatedAt })
        .mockReturnValueOnce({ submissionOpen: true });
      expect(useMyDecklist(tournamentId, clock)?.submissionOpen).toBe(true);
      return lastQueryCall().args.now;
    };
    expect(read(60000, 30000)).toBe(30000);
    expect(read(120000, 90000)).toBe(90000);
    expect(read(180000, 90000)).toBe(90000);
    expect(read(90000 + reviewAfter, 90000)).toBe(90000 + reviewAfter);
  });

  it("the decklist status closes at the deadline without another read", () => {
    mocks.useConvexAuth.mockReturnValue(authStates.bothReady);
    const deadline = 120_000;
    const read = (clock: number) => {
      mocks.useQuery.mockReturnValueOnce({ submissionOpen: true, deadline });
      return useMyDecklistStatus(tournamentId, clock)?.submissionOpen;
    };
    expect(read(deadline - 1)).toBe(true);
    const subscription = lastQueryCall();
    expect(subscription).toEqual({
      name: "tournaments/decklists:getMyDecklistStatus",
      args: { tournamentId },
    });
    expect(read(deadline)).toBe(false);
    expect(lastQueryCall()).toEqual(subscription);
  });

  it("useMyDecklist subscribes once ready with a tournament id", () => {
    mocks.useConvexAuth.mockReturnValue(authStates.bothReady);
    mocks.useQuery.mockReturnValueOnce({ updatedAt: 100 });
    useMyDecklist(tournamentId, 123);
    expect(lastQueryCall()).toEqual({
      name: "tournaments/decklists:getMyDecklist",
      args: { tournamentId, now: 100 },
    });
  });

  it.each([
    [
      "useMyBadge",
      () => useMyBadge(conventionId),
      "conventions/registrations:getMyBadge",
      { conventionId },
    ],
    [
      "useMyRefundFlag",
      () => useMyRefundFlag(tournamentId),
      "payments/queries:getMyRefundFlag",
      { tournamentId },
    ],
    [
      "useMyBadgeRefundFlag",
      () => useMyBadgeRefundFlag(conventionId),
      "payments/queries:getMyBadgeRefundFlag",
      { conventionId },
    ],
  ] as const)(
    "%s waits for auth, then subscribes",
    (_name, hook, name, args) => {
      mocks.useConvexAuth.mockReturnValue(
        authStates.clerkSignedInConvexPending,
      );
      expect(hook()).toBeUndefined();
      expect(lastQueryCall()).toEqual({ name, args: "skip" });

      mocks.useConvexAuth.mockReturnValue(authStates.bothReady);
      hook();
      expect(lastQueryCall()).toEqual({ name, args });
    },
  );

  it.each([
    ["useMyBadge", () => useMyBadge(null)],
    ["useMyRefundFlag", () => useMyRefundFlag(null)],
    ["useMyBadgeRefundFlag", () => useMyBadgeRefundFlag(null)],
  ] as const)("%s skips without an id even when ready", (_name, hook) => {
    mocks.useConvexAuth.mockReturnValue(authStates.bothReady);
    hook();
    expect(lastQueryCall().args).toBe("skip");
  });
});
