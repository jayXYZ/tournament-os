import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ConvexError } from "convex/values";
import { getFunctionName, type FunctionReference } from "convex/server";
import type { PlayerTournamentEvent } from "@paper-pairings/core";
import PaymentScreen from "@/app/(tabs)/(home)/tournaments/[code]/payment";
import JoinScreen from "@/app/(tabs)/(home)/join/[code]";
import { redirectSystemPath } from "@/app/+native-intent";
import { JoinEventView } from "@/components/join-event-view";

const mock = vi.hoisted(() => ({
  platform: "ios",
  code: "ABC123",
  user: "p1",
  gate: "ready",
  connected: true,
  focused: true,
  preflight: vi.fn(),
  start: vi.fn(),
  order: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  routes: [] as string[],
  back: vi.fn(),
  open: vi.fn(),
  dismiss: vi.fn(),
  query: vi.fn(),
  event: vi.fn(),
  seat: vi.fn(),
  missed: vi.fn(),
  states: new Set<(state: string) => void>(),
}));
vi.mock("react-native", async (original) => {
  const rn = await original<typeof import("react-native")>();
  return {
    ...rn,
    Platform: {
      ...rn.Platform,
      get OS() {
        return mock.platform;
      },
    },
    AppState: {
      currentState: "active",
      addEventListener: (_: string, fn: (state: string) => void) => {
        mock.states.add(fn);
        return { remove: () => mock.states.delete(fn) };
      },
    },
  };
});
vi.mock("react-native-safe-area-context", async () => ({
  SafeAreaView: (await import("react-native")).View,
}));
vi.mock("@/lib/player-connection", () => ({
  usePlayerConnection: () => ({
    subject: mock.gate === "signedOut" ? null : mock.user,
    scope: mock.user,
    status: mock.connected ? mock.gate : "offline",
    rechecking: mock.connected && mock.gate === "rechecking",
    live:
      mock.connected &&
      ["ready", "signedOut", "rechecking"].includes(mock.gate),
  }),
}));
vi.mock("@/components/unverified-viewer-actions", () => ({
  UnverifiedViewerActions: () => null,
}));
vi.mock("@clerk/expo", () => ({ useAuth: () => ({ userId: mock.user }) }));
vi.mock("@/lib/use-app-auth", () => ({ useAppAuth: () => ({}) }));
vi.mock("expo-router", () => ({
  Redirect: ({
    href,
  }: {
    href: { pathname: string; params: { code: string } };
  }) => <div>{href.pathname + ":" + href.params.code}</div>,
  useNavigation: () => ({
    getState: () => ({ routes: mock.routes.map((name) => ({ name })) }),
    setOptions: vi.fn(),
  }),
  useIsFocused: () => mock.focused,
  useLocalSearchParams: () => ({
    code: mock.code,
    cancelled: "true",
    success: "true",
  }),
  useRouter: () => ({
    push: mock.push,
    dismissTo: mock.back,
    replace: mock.replace,
  }),
}));
vi.mock("expo-web-browser", () => ({
  openBrowserAsync: mock.open,
  dismissBrowser: mock.dismiss,
}));
vi.mock("convex/react", async (original) => ({
  ...(await original<typeof import("convex/react")>()),
  useQuery: (ref: FunctionReference<"query">, args: unknown) =>
    getFunctionName(ref) === "tournaments/lifecycle:getPublicTournament"
      ? mock.event(args)
      : mock.query(ref, args),
  useConvexConnectionState: () => ({
    isWebSocketConnected: mock.connected,
    connectionCount: 1,
  }),
}));
vi.mock("@paper-pairings/core", async (original) => ({
  ...(await original<typeof import("@paper-pairings/core")>()),
  useMyEntryOrder: mock.order,
  useJoinCode: () => ({
    state: "resolved",
    publicCode: "ABC123",
    inviteCode: "PRIVATE123",
  }),
  usePlayerTournamentAccess: () => ({
    state: "notRegistered",
    event,
    registration: null,
  }),
  useMyRefundFlag: () => ({ repeatDropFeesKept: true }),
  useMySeat: (id: string | null) => (id ? mock.seat() : undefined),
  useMissedCheckIn: (id: string | null) => (id ? mock.missed() : undefined),
  useFeePreview: () => ({
    entryFeeCents: 2000,
    platformFeeCents: 100,
    processingFeeCents: 94,
    totalCents: 2194,
  }),
}));
vi.mock("@paper-pairings/core/player-writes", () => ({
  useLiveEntryCheckout:
    (subject: string) => async (args: object, active: () => boolean) => {
      await mock.preflight();
      if (!active()) throw new Error("Checkout closed");
      return mock.start({ ...args, returnTo: "app", expectedSubject: subject });
    },
  useLivePlayerWrite: vi.fn(),
}));
vi.mock("@/components/public-decklists", () => ({
  PublicDecklists: () => null,
}));
vi.mock("@/lib/web-links", () => ({
  webConventionUrl: () => null,
  webEventUrl: () => "https://app.test/tournaments/ABC123",
}));
vi.mock("@/lib/client-clock", () => ({ useClientClock: () => 0 }));
vi.mock("@/components/sign-in-button", () => ({
  SignInButton: ({ label }: { label: string }) => <div>{label}</div>,
}));
vi.mock("@/components/unverified-viewer-shell", () => ({
  UnverifiedViewerShell: () => <div>Unverified</div>,
}));
vi.mock("@/components/toast", () => ({
  Toast: () => null,
  useToast: () => ({}),
}));

const tournament = {
  _id: "event",
  publicCode: "ABC123",
  lifecycle: "upcoming",
  registration: "open",
  name: "Cup",
  visibility: "private",
  startDate: 0,
  timeZone: "UTC",
  entryFeeCents: 2000,
  playerCapacity: 10,
  format: "modern",
};
const event = {
  tournament,
  publication: {},
  joinAccess: { invited: true, canClaim: false },
  registeredCount: 0,
  series: null,
  badgeGate: null,
  convention: null,
} as unknown as PlayerTournamentEvent;
const join = (
  <JoinEventView
    event={event}
    signedIn
    registration={null}
    inviteCode="PRIVATE123"
  />
);
const attempt = "bbbbbbbb-2222-4444-8888-111111111111";
const result = {
  kind: "checkout",
  appReturnId: attempt,
  appOrderId: "order",
  url: "https://checkout.stripe.com/c/pay/fixture",
};
const path = `paperpairings://tournaments/ABC123/payment?attempt=${attempt}`;
const intent = (url = path) =>
  redirectSystemPath({ path: url, initial: false });
const status = (state: string, confirmed = false) =>
  mock.query.mockReturnValue({
    tournamentId: "event",
    name: "Cup",
    confirmed,
    order: { status: state, totalCents: 2194, orderId: "order" },
  });
let root: Root;
let container: HTMLDivElement;
const render = (ui = <PaymentScreen />) => act(() => root.render(ui));
const text = () => container.textContent;
function click(label: string) {
  const button = Array.from(
    container.querySelectorAll<HTMLElement>('[role="button"]'),
  ).find((el) => el.textContent?.includes(label));
  if (!button) throw new Error("Missing " + label + " in " + text());
  button.click();
}
function appState(state: string) {
  for (const fn of mock.states) fn(state);
}

beforeEach(() => {
  vi.clearAllMocks();
  mock.back.mockReset();
  mock.replace.mockReset();
  mock.push.mockReset();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubEnv("EXPO_PUBLIC_NATIVE_ENTRY_CHECKOUT", "sandbox");
  Object.assign(mock, {
    platform: "ios",
    code: "ABC123",
    user: "p1",
    gate: "ready",
    connected: true,
    focused: true,
  });
  mock.start.mockResolvedValue(result);
  mock.event.mockReturnValue(event);
  mock.order.mockReturnValue(null);
  mock.open.mockReturnValue(new Promise(() => {}));
  mock.dismiss.mockResolvedValue({ type: "dismiss" });
  status("awaiting_payment");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  expect(mock.states.size).toBe(0);
});

test("default build keeps the web handoff and cannot launch payment from a link", async () => {
  vi.stubEnv("EXPO_PUBLIC_NATIVE_ENTRY_CHECKOUT", undefined);
  for (const url of [path, path.replace("payment?", "payment/?")]) {
    expect(redirectSystemPath({ path: url, initial: true })).toBe("/");
    expect(intent(url)).toBeNull();
  }
  render(join);
  expect(text()).not.toContain("with Stripe");
  await act(async () => click("on the web"));
  expect(mock.open).toHaveBeenCalledWith("https://app.test/tournaments/ABC123");
  render();
  expect(text()).toContain("isn’t available");
  expect(mock.query).not.toHaveBeenCalled();
  expect(mock.start).not.toHaveBeenCalled();
});

test.each([true, false])(
  "payment Back reaches the event then Home after joining (scanner %s)",
  async (scanned) => {
    const stack = ["index", ...(scanned ? ["scan"] : []), "join/[code]"];
    mock.routes = stack;
    mock.code = "PRIVATE123";
    const eventRoute = {
      pathname: "/tournaments/[code]",
      params: { code: "ABC123" },
    };
    mock.back.mockImplementationOnce((route) => {
      expect(route).toBe("/");
      stack.splice(1);
    });
    mock.replace.mockImplementationOnce((route) => {
      expect(route).toEqual(eventRoute);
      stack.splice(-1, 1, route.pathname);
    });
    mock.push.mockImplementation((route) => {
      expect(route.params).toEqual({ code: "ABC123" });
      stack.push(route.pathname);
    });
    render(<JoinScreen />);
    await act(async () => click("with Stripe"));
    expect(stack).toEqual([
      "index",
      eventRoute.pathname,
      "/tournaments/[code]/payment",
    ]);
    act(() => {
      intent();
    });
  },
);

test("noncanonical payment links cannot route or release a live browser", async () => {
  render(join);
  await act(async () => click("with Stripe"));
  for (const route of [
    "paperpairings:/tournaments/ABC123/payment",
    "paperpairings:tournaments/ABC123/payment",
    "paperpairings://tournaments/./ABC123/payment",
    "paperpairings://tournaments/x/../ABC123/payment",
    "paperpairings://x@tournaments/ABC123/payment",
    "paperpairings://tournaments:/ABC123/payment",
    "paperpairings://tournaments//ABC123/payment",
    "paperpairings:////tournaments/ABC123/payment",
    "paperpairings://tournaments/ABC123/%70ayment",
    "/tournaments/ABC123/payment",
  ]) {
    const url = route + "?attempt=" + attempt + "&next=bad";
    expect(intent(url)).toBeNull();
    expect(redirectSystemPath({ path: url, initial: true })).toBe("/");
  }
  expect(mock.dismiss).not.toHaveBeenCalled();
  expect(mock.push).toHaveBeenCalledTimes(1);
  act(() => {
    intent();
  });
  expect(mock.dismiss).toHaveBeenCalledOnce();
});

test("one private join tap owns the iOS browser, duplicate and late links cannot dismiss a retry", async () => {
  const first = Promise.withResolvers<{ type: string }>();
  mock.open.mockReturnValueOnce(first.promise);
  render(join);
  expect(text()).toContain("only the entry cost");
  await act(async () => {
    click("with Stripe");
    click("with Stripe");
  });
  expect(mock.start).toHaveBeenCalledTimes(1);
  expect(mock.start).toHaveBeenCalledWith({
    tournamentId: "event",
    expectedHoldDay: null,
    expectedSubject: "p1",
    returnTo: "app",
    inviteCode: "PRIVATE123",
  });
  expect(mock.push).toHaveBeenCalledExactlyOnceWith({
    pathname: "/tournaments/[code]/payment",
    params: { code: "ABC123" },
  });
  expect(mock.open).toHaveBeenCalledExactlyOnceWith(result.url);
  await act(async () =>
    root.render(
      <StrictMode>
        <PaymentScreen />
      </StrictMode>,
    ),
  );
  act(() => {
    appState("background");
    appState("active");
    intent(path.replace("ABC123", "XYZ123"));
    expect(intent(path.replace("payment?", "payment/?"))).toBeNull();
  });
  expect(mock.dismiss).not.toHaveBeenCalled();
  act(() => {
    expect(intent(path + "&cancelled=true")).toBeNull();
    expect(intent()).toBeNull();
  });
  expect(mock.dismiss).toHaveBeenCalledTimes(1);
  expect(text()).toContain("Waiting for payment");
  mock.start.mockResolvedValueOnce({
    ...result,
    appReturnId: attempt.replace("bbbb", "cccc"),
  });
  await act(async () => click("Retry payment"));
  expect(mock.start).toHaveBeenLastCalledWith({
    tournamentId: "event",
    expectedHoldDay: null,
    expectedSubject: "p1",
    expectedOrderId: "order",
    returnTo: "app",
  });
  await act(async () => {
    first.resolve({ type: "dismiss" });
    intent();
  });
  expect(mock.dismiss).toHaveBeenCalledTimes(1);
  expect(text()).toContain("Checkout is open");
  act(() => {
    intent(path.replace("bbbb", "cccc"));
  });
  status("paid", true);
  render();
  expect(text()).toContain("seat is confirmed");
  expect(text()).not.toContain("Retry");
  expect(mock.push).toHaveBeenCalledTimes(1);
  expect(mock.start).toHaveBeenCalledTimes(2);
  act(() => click("Back to event"));
  expect(mock.back).toHaveBeenCalledWith({
    pathname: "/tournaments/[code]",
    params: { code: "ABC123" },
  });
});

test.each([true, false])(
  "Android opened is not a close, link first = %s",
  async (linkFirst) => {
    mock.platform = "android";
    mock.open.mockResolvedValue({ type: "opened" });
    render();
    await act(async () => click("Retry payment"));
    expect(mock.states.size).toBe(1);
    act(() => appState("active"));
    expect(text()).toContain("Checkout is open");
    act(() => {
      appState("background");
      if (linkFirst) intent();
      appState("active");
      intent();
    });
    expect(mock.states.size).toBe(0);
    expect(text()).toContain("Retry payment");
    expect(mock.dismiss).not.toHaveBeenCalled();
    expect(mock.push).not.toHaveBeenCalled();
    expect(mock.start).toHaveBeenCalledTimes(1);
  },
);

test("Android Back without a link and iOS Done both leave a payable order", async () => {
  mock.platform = "android";
  mock.open.mockResolvedValueOnce({ type: "opened" });
  render();
  await act(async () => click("Retry payment"));
  act(() => {
    appState("background");
    appState("active");
  });
  mock.platform = "ios";
  mock.open.mockResolvedValueOnce({ type: "cancel" });
  await act(async () => click("Retry payment"));
  expect(text()).toContain("Waiting for payment");
  mock.start.mockRejectedValueOnce(
    new ConvexError("Previous payment is still being processed"),
  );
  await act(async () => click("Retry payment"));
  expect(text()).toContain("still being processed");
  status("paid", true);
  render();
  expect(text()).toContain("seat is confirmed");
  expect(text()).not.toContain("still being processed");
  expect(mock.open).toHaveBeenCalledTimes(2);
});

test.each(["ready", "signedOut"])(
  "a cold visible roster link redirects before payment for %s",
  (gate) => {
    mock.gate = gate;
    mock.event.mockReturnValue(undefined);
    render();
    expect(text()).not.toMatch(/Sign in|payment/i);
    mock.event.mockReturnValue({ tournament: { format: "registration only" } });
    render();
    expect(text()).toContain("/tournaments/[code]:ABC123");
    expect(text()).not.toMatch(/Sign in|payment/i);
    expect(mock.query).not.toHaveBeenCalled();
    expect(mock.start).not.toHaveBeenCalled();
  },
);

test("an unresolved signed-out event offers generic sign-in without a payment read", () => {
  mock.gate = "signedOut";
  mock.event.mockReturnValue(null);
  render();
  expect(text()).toContain("Sign in to view the event");
  expect(text()).not.toMatch(/payment/i);
  expect(mock.query).not.toHaveBeenCalled();
});

test.each(["hidden", "roster"])(
  "a failed cold event lookup recovers to a %s link without reading payment",
  async (destination) => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      mock.gate = "signedOut";
      mock.event.mockImplementation(() => {
        throw new ConvexError("private roster diagnostic");
      });
      render();
      expect(text()).toContain("Couldn’t check this event");
      expect(text()).toContain("Back to event");
      expect(text()).not.toMatch(/private|roster|payment|sign in/i);
      mock.event.mockReturnValue(undefined);
      await act(async () => click("Check event"));
      expect(text()).toContain("Checking the event");
      mock.event.mockReturnValue(
        destination === "hidden"
          ? null
          : { tournament: { format: "registration only" } },
      );
      render();
      expect(text()).toContain(
        destination === "hidden"
          ? "Sign in to view the event"
          : "/tournaments/[code]:ABC123",
      );
      expect(text()).not.toMatch(/private|roster|payment/i);
      expect(mock.query).not.toHaveBeenCalled();
      expect(mock.start).not.toHaveBeenCalled();
      expect(mock.open).not.toHaveBeenCalled();
    } finally {
      quiet.mockRestore();
    }
  },
);

test("losing event access removes payment recovery before another status read", () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    mock.query.mockImplementation(() => {
      throw new Error("private order diagnostic");
    });
    render();
    expect(text()).toContain("Check payment status");
    mock.query.mockClear();
    mock.event.mockReturnValue(null);
    render();
    expect(text()).toContain("Event unavailable");
    expect(text()).not.toMatch(/payment|diagnostic|Cup/i);
    expect(mock.query).not.toHaveBeenCalled();
    act(() => click("Back to event"));
    expect(mock.back).toHaveBeenCalledExactlyOnceWith({
      pathname: "/tournaments/[code]",
      params: { code: "ABC123" },
    });
    expect(mock.start).not.toHaveBeenCalled();
    expect(mock.open).not.toHaveBeenCalled();
  } finally {
    quiet.mockRestore();
  }
});

test("cold returns, viewer changes, offline and stale actions never authorize payment", async () => {
  expect(redirectSystemPath({ path, initial: true })).toBe(
    "/tournaments/ABC123/payment",
  );
  expect(intent("paperpairings://join/ABC123")).toBe(
    "paperpairings://join/ABC123",
  );
  const pending = Promise.withResolvers<typeof result>();
  mock.start.mockReturnValueOnce(pending.promise);
  render();
  expect(mock.start).not.toHaveBeenCalled();
  await act(async () => click("Retry payment"));
  mock.user = "p2";
  mock.code = "XYZ123";
  mock.query.mockReturnValue(undefined);
  render();
  expect(mock.query).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.objectContaining({ expectedSubject: "p2", publicCode: "XYZ123" }),
  );
  expect(text()).not.toContain("Cup");
  await act(async () => pending.resolve(result));
  expect(mock.open).not.toHaveBeenCalled();
  status("paid", true);
  mock.connected = false;
  render();
  expect(text()).toContain("Reconnect");
  mock.connected = true;
  mock.gate = "signedOut";
  render();
  expect(text()).toContain("Sign in");
  mock.gate = "unverified";
  render();
  expect(text()).toBe("Unverified");
});

test("leaving the screen disposes the active browser and consumes late returns", async () => {
  render();
  await act(async () => click("Retry payment"));
  mock.focused = false;
  await act(async () => root.render(<PaymentScreen />));
  expect(mock.dismiss).toHaveBeenCalledTimes(1);
  expect(intent()).toBeNull();
  expect(mock.push).not.toHaveBeenCalled();
});

test.each([
  ["paid", "don’t have a confirmed seat"],
  ["partially_refunded", "partially refunded"],
  ["refunded", "refunded in full"],
  ["disputed", "under dispute"],
  ["expired", "not completed"],
])("displays only the server outcome for %s", (state, expected) => {
  status(state);
  render();
  expect(text()).toContain(expected);
  expect(text()).not.toContain("Retry");
  expect(text()).not.toContain("entry cost");
  if (state === "paid") {
    expect(text()).not.toContain("refund");
    expect(text()).toContain("contact the organizer");
  }
  if (state === "partially_refunded") {
    expect(text()).not.toMatch(/fees|repeat|in full/i);
    expect(text()).toContain("Contact the organizer");
  }
});

test("a claimed registration, unsafe provider URL and revoked browser grant cannot open another page", async () => {
  render(join);
  mock.start.mockResolvedValueOnce({ kind: "registered" });
  await act(async () => click("with Stripe"));
  expect(mock.push).not.toHaveBeenCalled();
  mock.start.mockResolvedValueOnce({
    ...result,
    url: "https://checkout.stripe.com.example.test/pay",
  });
  await act(async () => click("with Stripe"));
  expect(text()).toContain("Could not open checkout");
  expect(mock.open).not.toHaveBeenCalled();
  mock.open.mockRejectedValueOnce(new Error("private browser details"));
  await act(async () => click("with Stripe"));
  render();
  expect(text()).not.toContain("private browser details");
  expect(text()).toContain("Retry payment");
  expect(intent(path + "&next=bad")).toBeNull();
});

test("Back and a second pay tap during creation cannot race a new session", async () => {
  const pending = Promise.withResolvers<typeof result>();
  mock.start.mockReturnValueOnce(pending.promise);
  render();
  await act(async () => click("Retry payment"));
  render(join);
  await act(async () => click("with Stripe"));
  expect(mock.start).toHaveBeenCalledTimes(1);
  await act(async () => pending.resolve(result));
  expect(mock.open).not.toHaveBeenCalled();
  expect(mock.push).not.toHaveBeenCalled();
});

test("Back removes Android listener before a delayed browser result", async () => {
  mock.platform = "android";
  const pending = Promise.withResolvers<{ type: string }>();
  mock.open.mockReturnValueOnce(pending.promise);
  render();
  await act(async () => click("Retry payment"));
  expect(mock.states.size).toBe(1);
  await act(async () => root.render(join));
  expect(mock.states.size).toBe(0);
  await act(async () => {
    pending.resolve({ type: "opened" });
    appState("active");
    intent();
  });
  expect(mock.push).not.toHaveBeenCalled();
});

test("sandbox direct entry keeps required answers on the filing, never on navigation or a retry", async () => {
  const direct = {
    ...event,
    tournament: {
      ...event.tournament,
      registrationFields: {
        publisher: "off",
        eligibility: "required",
      } as const,
    },
  };
  render(
    <JoinEventView
      event={direct}
      signedIn
      registration={null}
      inviteCode="PRIVATE123"
    />,
  );
  const checkbox = container.querySelector<HTMLElement>('[role="checkbox"]')!;
  act(() => checkbox.click());
  const pending = Promise.withResolvers<typeof result>();
  mock.start.mockReturnValueOnce(pending.promise);
  await act(async () => click("with Stripe"));
  expect(mock.start).toHaveBeenCalledExactlyOnceWith({
    tournamentId: "event",
    expectedHoldDay: null,
    expectedSubject: "p1",
    returnTo: "app",
    inviteCode: "PRIVATE123",
    answers: { eligible: true },
  });

  // The filing can reach the live query before the HTTP action returns.
  mock.order.mockReturnValue({
    purpose: "registration",
    orderId: "order",
    status: "awaiting_payment",
    amountBreakdown: {
      totalCents: 2194,
      entryFeeCents: 2000,
      platformFeeCents: 100,
      processingFeeCents: 94,
    },
  });
  mock.query.mockReturnValue(null);
  render(
    <JoinEventView
      event={direct}
      signedIn
      registration={
        { _id: "entry", entryStatus: "pending" } as NonNullable<
          Parameters<typeof JoinEventView>[0]["registration"]
        >
      }
      inviteCode="PRIVATE123"
    />,
  );
  expect(container.querySelector('[role="checkbox"]')).toBeNull();
  await act(async () => pending.resolve(result));
  expect(mock.open).toHaveBeenCalledExactlyOnceWith(result.url);
  expect(mock.push).toHaveBeenCalledExactlyOnceWith({
    pathname: "/tournaments/[code]/payment",
    params: { code: "ABC123" },
  });
  status("awaiting_payment");
  render();
  act(() => {
    intent();
  });
  await act(async () => click("Retry payment"));
  expect(mock.start.mock.calls[1]![0]).not.toHaveProperty("answers");
  expect(mock.start.mock.calls[1]![0]).not.toHaveProperty("inviteCode");
});

test("cold offer return shows the server warnings and submits only the current order and admission", async () => {
  expect(
    redirectSystemPath({ path: path + "&cancelled=true", initial: true }),
  ).toBe("/tournaments/ABC123/payment");
  mock.query.mockReturnValue({
    tournamentId: "event",
    name: "Cup",
    confirmed: false,
    admissionRevision: "current",
    scheduleWarning: "same_start",
    repeatDropFeesKept: true,
    order: {
      status: "requires_payment",
      totalCents: 2194,
      orderId: "offer",
      offerExpiresAt: 1900000000000,
    },
  });
  render();
  mock.start.mockResolvedValueOnce({ ...result, appOrderId: "offer" });
  expect(text()).toContain("Schedule conflict");
  expect(text()).toContain("only the entry cost");
  expect(text()).toContain("Pay by");
  expect(mock.start).not.toHaveBeenCalled();
  await act(async () => click("Retry payment"));
  expect(mock.start).toHaveBeenCalledExactlyOnceWith({
    tournamentId: "event",
    expectedOrderId: "offer",
    expectedRevision: "current",
    expectedHoldDay: null,
    expectedSubject: "p1",
    returnTo: "app",
  });
});

test.each(["checking", "rechecking"])(
  "warm return (%s) waits for foreground verification and never reuses the earlier seat or payment",
  async (gate) => {
    render();
    const previous = mock.query.mock.calls.at(-1)![1].observation;
    await act(async () => click("Retry payment"));
    mock.gate = gate;
    render();
    await act(async () => {
      intent();
    });
    expect(mock.dismiss).toHaveBeenCalledOnce();
    expect(text()).not.toMatch(/Cup|Retry payment/);
    const observations = mock.query.mock.calls.length;
    mock.gate = "unverified";
    render();
    expect(mock.query).toHaveBeenCalledTimes(observations);
    expect(text()).toBe("Unverified");
    mock.gate = "ready";
    mock.query.mockReturnValue(null);
    render();
    expect(mock.query.mock.calls.at(-1)![1].observation).not.toEqual(previous);
    expect(text()).toContain("Event unavailable");
    expect(mock.start).toHaveBeenCalledOnce();
  },
);

test("a paid queue waits for an offer, then pays the observed admission without claiming a pending refund arrived", async () => {
  mock.start.mockResolvedValueOnce({ ...result, appOrderId: "offer" });
  const queued = {
    ...event,
    tournament: { ...event.tournament, automaticWaitlist: true },
  };
  render(<JoinEventView event={queued} signedIn registration={null} />);
  expect(text()).toContain("Request payment offer");
  expect(text()).toContain("only the entry cost");
  expect(text()).not.toMatch(/received a refund|with Stripe/);
  mock.order.mockReturnValue({
    purpose: "registration",
    status: "requires_payment",
    orderId: "offer",
    offerExpiresAt: 1900000000000,
    amountBreakdown: {
      totalCents: 2194,
      entryFeeCents: 2000,
      platformFeeCents: 100,
      processingFeeCents: 94,
    },
  });
  render(
    <JoinEventView
      event={queued}
      signedIn
      registration={
        {
          _id: "entry",
          entryStatus: "pending",
          admissionRevision: "offer-revision",
        } as NonNullable<Parameters<typeof JoinEventView>[0]["registration"]>
      }
    />,
  );
  expect(text()).toContain("Pay by");
  await act(async () => click("with Stripe"));
  expect(mock.start).toHaveBeenCalledExactlyOnceWith({
    tournamentId: "event",
    expectedOrderId: "offer",
    expectedRevision: "offer-revision",
    expectedHoldDay: null,
    expectedSubject: "p1",
    returnTo: "app",
  });
  render();
  act(() => {
    intent();
  });
});

test.each(["canceled", "paid", "replacement", "new admission", "full"])(
  "a delayed retry cannot reopen the browser after a live change: %s",
  async (change) => {
    const pending = Promise.withResolvers<typeof result>();
    mock.start.mockReturnValueOnce(pending.promise);
    render();
    const before = mock.query.mock.calls.at(-1)![1].observation;
    await act(async () => click("Retry payment"));
    expect(mock.query.mock.calls.at(-1)![1].observation).toEqual(before);
    mock.query.mockReturnValue({
      tournamentId: "event",
      name: "Cup",
      confirmed: change === "paid",
      retryBlocked: change === "full" ? "full" : undefined,
      admissionRevision: change === "new admission" ? "new" : undefined,
      order: {
        status:
          change === "paid" || change === "canceled"
            ? change
            : "awaiting_payment",
        orderId: change === "replacement" ? "other" : "order",
        totalCents: 2194,
      },
    });
    render();
    if (change === "full") {
      expect(text()).toContain("tournament is full");
      expect(text()).not.toContain("Retry payment");
    }
    // Even if the original view returns, a revoked request stays revoked.
    status("awaiting_payment");
    render();
    await act(async () => pending.resolve(result));
    expect(mock.open).not.toHaveBeenCalled();
    expect(mock.push).not.toHaveBeenCalled();
    expect(mock.start).toHaveBeenCalledTimes(1);
  },
);

test("a live offer withdrawal invalidates the join request before the browser opens", async () => {
  const pending = Promise.withResolvers<typeof result>();
  mock.start.mockReturnValueOnce(pending.promise);
  mock.order.mockReturnValue({
    purpose: "registration",
    status: "requires_payment",
    orderId: "order",
    amountBreakdown: {
      totalCents: 2194,
      entryFeeCents: 2000,
      platformFeeCents: 100,
      processingFeeCents: 94,
    },
  });
  render(
    <JoinEventView
      event={event}
      signedIn
      registration={
        { _id: "entry", entryStatus: "pending" } as NonNullable<
          Parameters<typeof JoinEventView>[0]["registration"]
        >
      }
      inviteCode="PRIVATE123"
    />,
  );
  await act(async () => click("with Stripe"));
  mock.order.mockReturnValue(null);
  render(join);
  await act(async () => pending.resolve(result));
  expect(mock.open).not.toHaveBeenCalled();
  expect(mock.push).not.toHaveBeenCalled();
});

test("a claimed seat with no linked order reports the seat without asserting a charge", () => {
  mock.query.mockReturnValue({
    tournamentId: "event",
    name: "Cup",
    confirmed: true,
    order: null,
  });
  render();
  expect(text()).toContain("Your seat is confirmed");
  expect(text()).not.toMatch(
    /Payment received|Retry payment|account you used to pay/,
  );
});

test("a mismatched checkout response never opens a replacement order", async () => {
  mock.start.mockResolvedValueOnce({ ...result, appOrderId: "other" });
  render();
  await act(async () => click("Retry payment"));
  expect(mock.open).not.toHaveBeenCalled();
  expect(text()).toContain("Retry payment");
});

test("Android split-screen can recheck without a background event or a second checkout", async () => {
  mock.platform = "android";
  mock.open.mockResolvedValueOnce({ type: "opened" });
  render();
  await act(async () => click("Retry payment"));
  expect(mock.states.size).toBe(1);
  status("paid", true);
  act(() => click("Check payment status"));
  expect(text()).toContain("Your seat is confirmed");
  expect(mock.states.size).toBe(0);
  expect(mock.start).toHaveBeenCalledOnce();
  expect(mock.dismiss).not.toHaveBeenCalled();
  expect(intent()).toBeNull();
});

test("expired offers have no retry button even before the expiry sweep runs", () => {
  mock.query.mockReturnValue({
    tournamentId: "event",
    name: "Cup",
    confirmed: false,
    order: {
      status: "requires_payment",
      orderId: "order",
      totalCents: 2194,
      offerExpiresAt: -1,
    },
  });
  render();
  expect(text()).toContain("offer has expired");
  expect(text()).not.toContain("Retry payment");
});

function showPendingEntry(
  offerExpiresAt?: number,
  currentEvent = event,
  offerRetired = false,
) {
  mock.order.mockReturnValue({
    offerRetired,
    purpose: "registration",
    orderId: "order",
    status: "awaiting_payment",
    offerExpiresAt,
    amountBreakdown: {
      totalCents: 2194,
      entryFeeCents: 2000,
      platformFeeCents: 100,
      processingFeeCents: 94,
    },
  });
  render(
    <JoinEventView
      event={currentEvent}
      signedIn
      registration={
        { _id: "entry", entryStatus: "pending" } as NonNullable<
          Parameters<typeof JoinEventView>[0]["registration"]
        >
      }
      inviteCode="PRIVATE123"
    />,
  );
}

test.each([undefined, "sandbox"])(
  "a rewind retires future-dated offers before the sweep (%s)",
  async (mode) => {
    vi.stubEnv("EXPO_PUBLIC_NATIVE_ENTRY_CHECKOUT", mode);
    const deadline = Date.now() + 60000;
    const response = Promise.withResolvers<typeof result>();
    if (mode) {
      showPendingEntry(deadline);
      mock.start.mockReturnValueOnce(response.promise);
      await act(async () => click("with Stripe"));
    }
    showPendingEntry(deadline, event, true);
    expect(text()).toContain("offer has expired");
    expect(text()).not.toMatch(
      /Pay by|with Stripe|Pay on the web|Complete payment/,
    );
    expect(text()).toContain("Withdraw registration");
    await act(async () => response.resolve(result));
    expect(mock.open).not.toHaveBeenCalled();
  },
);

test("a cancelled Guest comparison follows the current preview and never enters navigation", async () => {
  const preview = (cancelledGuestFiling: string) => (
    <JoinEventView
      signedIn
      registration={null}
      event={{
        ...event,
        joinAccess: { ...event.joinAccess, cancelledGuestFiling },
      }}
    />
  );
  const response = Promise.withResolvers<typeof result>();
  mock.start.mockReturnValueOnce(response.promise);
  render(preview("old"));
  await act(async () => click("with Stripe"));
  expect(mock.start.mock.calls[0]![0].expectedCancelledFiling).toBe("old");
  render(preview("new"));
  await act(async () => response.resolve(result));
  expect(mock.open).not.toHaveBeenCalled();
  await act(async () => click("with Stripe"));
  expect(mock.start.mock.calls[1]![0].expectedCancelledFiling).toBe("new");
  expect(mock.push).toHaveBeenCalledExactlyOnceWith({
    pathname: "/tournaments/[code]/payment",
    params: { code: "ABC123" },
  });
  act(() => {
    intent();
  });
});

test.each(["full", "closed", "missing", "wrong_day"] as const)(
  "join blocks the app handoff if the open order becomes unavailable (%s)",
  async (block) => {
    const response = Promise.withResolvers<typeof result>();
    mock.start.mockReturnValueOnce(response.promise);
    showPendingEntry();
    await act(async () => click("with Stripe"));
    showPendingEntry(undefined, {
      ...event,
      registeredCount: block === "full" ? event.tournament.playerCapacity : 0,
      series: null,
      badgeGate: block === "missing" || block === "wrong_day" ? block : null,
      tournament: {
        ...event.tournament,
        lifecycle: block === "closed" ? "in_progress" : "upcoming",
      },
    });
    expect(text()).not.toMatch(/with Stripe|Pay on the web/);
    if (block === "wrong_day") {
      expect(text()).toContain(
        "Your convention badge does not cover this event’s date. Contact the organizer for help.",
      );
      expect(text()).toContain("Withdraw registration");
    }
    expect(mock.start).toHaveBeenCalledOnce();
    await act(async () => response.resolve(result));
    expect(mock.open).not.toHaveBeenCalled();
  },
);

test.each([undefined, "awaiting_payment", "requires_payment"])(
  "a new filing waits for a settled previous order read (%s)",
  async (status) => {
    mock.order.mockReturnValue(status && { orderId: "other", status });
    render(join);
    await act(async () => click("with Stripe"));
    expect(mock.start).not.toHaveBeenCalled();
    expect(mock.open).not.toHaveBeenCalled();
  },
);

test("a new cancellation on the same staff row invalidates an orderless app filing", async () => {
  const entry = (cancelledFiling: string) => (
    <JoinEventView
      event={event}
      signedIn
      registration={
        {
          _id: "entry",
          entryStatus: "cancelled",
          cancelledFiling,
        } as NonNullable<Parameters<typeof JoinEventView>[0]["registration"]>
      }
    />
  );
  const response = Promise.withResolvers<typeof result>();
  mock.start.mockReturnValueOnce(response.promise);
  render(entry("first"));
  await act(async () => click("with Stripe"));
  expect(mock.start.mock.calls[0]![0].expectedCancelledFiling).toBe("first");
  render(entry("second"));
  await act(async () => response.resolve(result));
  expect(mock.open).not.toHaveBeenCalled();
  expect(mock.push).not.toHaveBeenCalled();
  expect(text()).toContain("Checkout wasn’t opened");
});

test("a web order seen during account verification stops the first app filing before send", async () => {
  const verification = Promise.withResolvers<void>();
  mock.preflight.mockReturnValueOnce(verification.promise);
  render(join);
  await act(async () => click("with Stripe"));
  expect(mock.preflight).toHaveBeenCalledOnce();
  showPendingEntry();
  await act(async () => verification.resolve());
  expect(mock.start).not.toHaveBeenCalled();
  expect(mock.open).not.toHaveBeenCalled();
  expect(text()).toContain("Checkout wasn’t opened");
});

test.each(["join", "retry"])(
  "%s stops offering payment at a mid-minute deadline even during a request",
  async (surface) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-18T12:00:14Z"));
    const offerExpiresAt = Date.now() + 1000;
    const response = Promise.withResolvers<typeof result>();
    mock.start.mockReturnValueOnce(response.promise);
    if (surface === "join") showPendingEntry(offerExpiresAt);
    else {
      mock.query.mockReturnValue({
        tournamentId: "event",
        name: "Cup",
        confirmed: false,
        order: {
          status: "requires_payment",
          orderId: "order",
          totalCents: 2194,
          offerExpiresAt,
        },
      });
      render();
    }
    expect(text()).toContain("Pay by");
    await act(async () =>
      click(surface === "join" ? "with Stripe" : "Retry payment"),
    );
    expect(mock.start).toHaveBeenCalledOnce();
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(text()).toContain("offer has expired");
    expect(text()).not.toMatch(
      /Pay by|with Stripe|Pay on the web|Retry payment/,
    );
    if (surface === "join") expect(text()).toContain("Withdraw registration");
    await act(async () => response.resolve(result));
    expect(mock.open).not.toHaveBeenCalled();
  },
);

test.each(["  ", " SYN-123 "])(
  "native filing normalizes the optional publisher ID %j like registration",
  async (input) => {
    const qualifier = {
      ...event,
      tournament: {
        ...event.tournament,
        registrationFields: {
          publisher: "optional",
          eligibility: "required",
        } as const,
        detailsMarkdown: "Finalists only.",
      },
    };
    render(
      <JoinEventView
        event={qualifier}
        signedIn
        registration={null}
        inviteCode="PRIVATE123"
      />,
    );
    expect(text()).toContain("Finalists only.");
    act(() => {
      const field = container.querySelector<HTMLInputElement>(
        'input[aria-label="Publisher ID"]',
      )!;
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(field, input);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() =>
      container.querySelector<HTMLElement>('[role="checkbox"]')!.click(),
    );
    mock.start.mockResolvedValueOnce({ kind: "registered" });
    await act(async () => click("with Stripe"));
    expect(mock.start.mock.calls[0]![0].answers).toEqual({
      publisherId: input.trim() || undefined,
      eligible: true,
    });
    expect(mock.open).not.toHaveBeenCalled();
  },
);

test.each(["matching", "other order", "later revision"])(
  "a versioned re-entry accepts only the first observed admission and the returned order (%s)",
  async (scenario) => {
    const entry = (
      entryStatus: "cancelled" | "pending",
      admissionRevision: string,
    ) => (
      <JoinEventView
        event={event}
        signedIn
        registration={
          { _id: "entry", entryStatus, admissionRevision } as NonNullable<
            Parameters<typeof JoinEventView>[0]["registration"]
          >
        }
        inviteCode="PRIVATE123"
      />
    );
    const response = Promise.withResolvers<typeof result>();
    mock.start.mockReturnValueOnce(response.promise);
    mock.order.mockReturnValue({ orderId: "previous", status: "canceled" });
    render(entry("cancelled", "reviewed"));
    await act(async () => click("with Stripe"));
    expect(mock.start.mock.calls[0]![0].expectedRevision).toBe("reviewed");
    expect(mock.start.mock.calls[0]![0].previousOrderId).toBe("previous");
    mock.order.mockReturnValue({
      purpose: "registration",
      orderId: "order",
      status: "requires_payment",
      amountBreakdown: {
        totalCents: 2194,
        entryFeeCents: 2000,
        platformFeeCents: 100,
        processingFeeCents: 94,
      },
    });
    render(entry("pending", "new"));
    if (scenario === "later revision") render(entry("pending", "replacement"));
    const appOrderId = scenario === "other order" ? "other" : "order";
    await act(async () => response.resolve({ ...result, appOrderId }));
    if (scenario === "matching") {
      expect(mock.open).toHaveBeenCalledExactlyOnceWith(result.url);
      act(() => {
        intent();
      });
    } else {
      expect(mock.open).not.toHaveBeenCalled();
      expect(mock.push).not.toHaveBeenCalled();
    }
  },
);

test("an interrupted return rechecks only payment status after a failed read", async () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    render();
    await act(async () => click("Retry payment"));
    expect(text()).toContain("Checkout is open");
    mock.connected = false;
    render();
    await act(async () => {
      expect(intent()).toBeNull();
    });
    expect(text()).not.toMatch(/Cup|Retry payment|seat is confirmed/);
    expect(mock.dismiss).toHaveBeenCalledOnce();

    mock.connected = true;
    mock.query.mockImplementation(() => {
      throw new Error("private order diagnostic");
    });
    render();
    const failed = mock.query.mock.lastCall![1];
    expect(text()).toContain("Couldn’t check your payment");
    expect(text()).not.toMatch(
      /private order|Cup|No payment found|Retry payment|seat is confirmed/,
    );
    mock.query.mockReturnValue(undefined);
    await act(async () => click("Check payment status"));
    expect(mock.query.mock.lastCall![1]).toMatchObject({
      expectedSubject: "p1",
      publicCode: "ABC123",
      observation: expect.not.stringMatching(/^$/),
    });
    expect(mock.query.mock.lastCall![1].observation).not.toBe(
      failed.observation,
    );
    expect(text()).toContain("Checking your payment");
    expect(text()).not.toMatch(/No payment found|Retry payment/);
    status("paid", true);
    render();
    expect(text()).toContain("seat is confirmed");
    expect(mock.start).toHaveBeenCalledOnce();
    expect(mock.open).toHaveBeenCalledOnce();
    expect(mock.push).not.toHaveBeenCalled();
  } finally {
    quiet.mockRestore();
  }
});

test("a failed payment read cannot survive a viewer change or authorize another checkout", () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    render();
    expect(text()).toContain("Retry payment");
    mock.query.mockImplementation(() => {
      throw new ConvexError("private diagnostic");
    });
    render();
    expect(text()).toContain("Check payment status");
    expect(text()).not.toMatch(/private diagnostic|Cup|Retry payment/);
    mock.user = "p2";
    mock.query.mockReturnValue({
      name: "Different event",
      confirmed: false,
      order: null,
    });
    render();
    expect(mock.query.mock.lastCall![1].expectedSubject).toBe("p2");
    expect(text()).toContain("No payment found");
    expect(text()).not.toMatch(/Check payment status|Cup|Retry payment/);
    mock.query.mockReturnValue(null);
    render();
    expect(text()).toContain("Event unavailable");
    expect(text()).not.toMatch(
      /Different event|No payment found|Retry payment/,
    );
    act(() => click("Back to event"));
    expect(mock.back).toHaveBeenCalledExactlyOnceWith({
      pathname: "/tournaments/[code]",
      params: { code: "ABC123" },
    });
    expect(mock.start).not.toHaveBeenCalled();
    expect(mock.open).not.toHaveBeenCalled();
  } finally {
    quiet.mockRestore();
  }
});

test("a late checkout response after disconnect cannot reopen the browser or replay the write", async () => {
  const pending = Promise.withResolvers<typeof result>();
  mock.start.mockReturnValueOnce(pending.promise);
  render();
  await act(async () => click("Retry payment"));
  mock.connected = false;
  render();
  expect(text()).not.toMatch(/Cup|Retry payment/);
  mock.connected = true;
  mock.query.mockReturnValue(undefined);
  render();
  await act(async () => pending.resolve(result));
  expect(text()).toContain("Checking your payment");
  expect(mock.open).not.toHaveBeenCalled();
  expect(mock.push).not.toHaveBeenCalled();
  status("awaiting_payment");
  render();
  expect(text()).toContain("Waiting for payment confirmation");
  expect(mock.start).toHaveBeenCalledOnce();
});

test("recovering a failed read after offer expiry cannot hand off a pending checkout or replay it", async () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    vi.useFakeTimers();
    const response = Promise.withResolvers<typeof result>();
    mock.start.mockReturnValueOnce(response.promise);
    const offer = {
      tournamentId: "event",
      name: "Cup",
      confirmed: false,
      order: {
        status: "requires_payment",
        orderId: "order",
        totalCents: 2194,
        offerExpiresAt: Date.now() + 1000,
      },
    };
    mock.query.mockReturnValue(offer);
    render();
    await act(async () => click("Retry payment"));
    expect(mock.start).toHaveBeenCalledOnce();
    mock.query.mockImplementation(() => {
      throw new Error("private order diagnostic");
    });
    render();
    expect(text()).toContain("Couldn’t check your payment");
    expect(text()).not.toMatch(/private order|Cup|Pay by|Retry payment/);

    act(() => vi.advanceTimersByTime(1000));
    mock.query.mockReturnValue(offer);
    await act(async () => click("Check payment status"));
    expect(text()).toContain("offer has expired");
    await act(async () => response.resolve(result));
    expect(text()).not.toMatch(/Pay by|Retry payment|Checkout is open/);
    expect(mock.start).toHaveBeenCalledOnce();
    expect(mock.open).not.toHaveBeenCalled();
    expect(mock.push).not.toHaveBeenCalled();
  } finally {
    quiet.mockRestore();
  }
});

test("offers no retry outside an on-demand event's day", () => {
  for (const [opensAt, closesAt, message] of [
    [1, 2, "isn’t open yet"],
    [-2, -1, "Registration is closed."],
  ] as const) {
    mock.query.mockReturnValue({
      tournamentId: "event",
      name: "Cup",
      confirmed: false,
      onDemandHours: { opensAt, closesAt },
      order: {
        status: "requires_payment",
        orderId: "order",
        totalCents: 2194,
      },
    });
    render();
    expect(text()).toContain(message);
    expect(text()).not.toContain("Retry payment");
  }
});

test("a retry says when the card is charged, as the event stands now", async () => {
  const today = { opensAt: 0, closesAt: Number.MAX_SAFE_INTEGER };
  for (const [onDemandHours, terms] of [
    [today, "held now and charged when your session starts"],
    [undefined, "Your card is charged when you pay."],
    [today, "held now and charged when your session starts"],
  ] as const) {
    mock.query.mockReturnValue({
      tournamentId: "event",
      name: "Cup",
      confirmed: false,
      onDemandHours,
      order: {
        status: "requires_payment",
        orderId: "order",
        totalCents: 2194,
      },
    });
    render();
    expect(text()).toContain(terms);
    mock.start.mockResolvedValueOnce({ kind: "registered" });
    await act(async () => click("Retry payment"));
    expect(mock.start.mock.lastCall![0].expectedHoldDay).toBe(
      onDemandHours?.opensAt ?? null,
    );
  }
});

test("paying for an on-demand event leads to a place in line, a seat, or why it was lost", () => {
  const show = (order: string, session: object | null, confirmed = true) => {
    mock.query.mockReturnValue({
      tournamentId: "event",
      name: "Cup",
      confirmed,
      session,
      // Its hours no longer show once the line has closed.
      onDemandHours: confirmed
        ? { opensAt: 0, closesAt: Number.MAX_SAFE_INTEGER }
        : undefined,
      line: true,
      order: { status: order, orderId: "order", totalCents: 2194 },
    });
    render();
  };
  show("authorized", null);
  expect(text()).toContain("You’re in line. Your card is on hold");
  const session = { publicCode: "POD003", name: "Friday Draft #3" };
  mock.seat.mockReturnValue({
    ...session,
    tournamentId: "session",
    lifecycle: "upcoming",
    checkIn: { by: 90_000, done: false, waitingFor: 4 },
  });
  show("authorized", session);
  expect(text()).toContain("You have a seat in Friday Draft #3");
  expect(text()).toContain("Check in within 1:30");
  expect(text()).toContain("charged when your session starts");
  expect(text()).not.toContain("You’re in line.");
  // The hold is released with the seat, which isn't a failed payment.
  mock.missed.mockReturnValue({ session: session.name, held: true });
  show("canceled", null, false);
  expect(text()).toContain(
    "You missed check-in for Friday Draft #3, so you lost your seat. Your card wasn’t charged.",
  );
  expect(text()).not.toContain("Payment was not completed");
  mock.missed.mockReset();
  mock.seat.mockReset();
});
