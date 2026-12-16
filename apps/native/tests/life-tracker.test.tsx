import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import PlayerTabs from "@/app/(tabs)/_layout";
import {
  TabTournamentProvider,
  usePublishTabTournament,
} from "@/lib/tab-tournament";
import Notice from "@/app/(tabs)/(home)/notice";
import HomeScreen from "@/app/(tabs)/(home)/index";
import LifeTrackerScreen from "@/app/(tabs)/life-tracker";
import SettingsScreen from "@/app/(tabs)/(settings)/settings";
import NotificationsScreen from "@/app/(tabs)/(settings)/notifications";

const mocks = vi.hoisted(() => ({
  file: { exists: false, create: vi.fn(), textSync: vi.fn(), write: vi.fn() },
  params: vi.fn(),
  path: vi.fn(),
  focused: vi.fn(),
  ready: vi.fn(),
  back: vi.fn(),
  canGoBack: vi.fn(),
  reset: vi.fn(),
  setParams: vi.fn(),
  navigate: vi.fn(),
  user: vi.fn(),
  viewer: vi.fn(),
  tournaments: vi.fn(),
  access: vi.fn(),
  current: vi.fn(),
}));
vi.mock("convex/react", async (original) => ({
  ...(await original<typeof import("convex/react")>()),
  useQuery: () => null,
}));
vi.mock("@/app/(tabs)/(home)/tournaments/[code]", () => ({
  EventScreen: () => null,
}));
vi.mock("expo-file-system", () => ({
  Paths: { document: "documents" },
  File: class {
    constructor() {
      return mocks.file;
    }
  },
}));
vi.mock("expo-router", async () => {
  const { useEffect } = await import("react");
  return {
    useFocusEffect(effect: () => void) {
      const active = mocks.ready() && mocks.focused();
      useEffect(() => {
        if (active) effect();
      }, [active, effect]);
    },
    useIsFocused: mocks.focused,
    usePathname: mocks.path,
    useLocalSearchParams: mocks.params,
    useNavigation: () => ({ reset: mocks.reset }),
    useRouter: () => ({
      canGoBack: mocks.canGoBack,
      back: mocks.back,
      setParams: mocks.setParams,
      navigate: mocks.navigate,
    }),
  };
});
vi.mock("expo-router/unstable-native-tabs", () => {
  const Trigger = Object.assign(
    ({
      name,
      accessibilityLabel,
      children,
      disablePopToTop,
    }: {
      name: string;
      accessibilityLabel: string;
      children: ReactNode;
      disablePopToTop?: boolean;
    }) => {
      return (
        <button
          data-route={name}
          aria-label={accessibilityLabel}
          data-disable-pop-to-top={disablePopToTop}
        >
          {children}
        </button>
      );
    },
    {
      Icon: () => null,
      Label: ({ hidden, children }: { hidden?: boolean; children?: string }) =>
        hidden ? null : (children ?? "Visible label"),
    },
  );
  return {
    NativeTabs: Object.assign(
      ({ hidden, children }: { hidden: boolean; children: ReactNode }) =>
        hidden ? null : <nav>{children}</nav>,
      { Trigger },
    ),
  };
});
vi.mock("expo-constants", () => ({
  default: { expoConfig: { version: "0.1.0" } },
}));
vi.mock("@clerk/expo", () => ({
  useAuth: () => ({ userId: mocks.user()?.id }),
  useUser: () => ({ user: mocks.user() }),
  useClerk: () => ({ signOut: vi.fn() }),
}));
vi.mock("@/lib/notification-device", () => ({}));
vi.mock("@clerk/expo/native", () => ({
  UserProfileView: () => null,
}));
vi.mock("expo-symbols", () => ({ SymbolView: () => null }));
vi.mock("@/components/brand-mark", () => ({ BrandMark: () => null }));
vi.mock("@/components/sign-in-button", () => ({ SignInButton: () => null }));
vi.mock("@/components/unverified-viewer-actions", () => ({
  UnverifiedViewerActions: () => null,
}));
vi.mock("expo-keep-awake", () => ({ useKeepAwake: vi.fn() }));
vi.mock("react-native-gesture-handler", async () => {
  const { Pressable, View } = await import("react-native");
  return { GestureHandlerRootView: View, RectButton: Pressable };
});
vi.mock("react-native-safe-area-context", async () => ({
  SafeAreaView: (await import("react-native")).View,
  useSafeAreaInsets: () => ({ top: 44, bottom: 32 }),
}));
vi.mock("@/lib/typography", () => ({ useNumeralFont: () => null }));
vi.mock("@/lib/use-app-auth", () => ({ useAppAuth: () => ({}) }));
vi.mock("@paper-pairings/core", async (original) => ({
  ...(await original<typeof import("@paper-pairings/core")>()),
  useViewerAuthGate: mocks.viewer,
  useMyTournaments: mocks.tournaments,
  usePlayerTournamentAccess: mocks.access,
  useMyCurrentMatch: mocks.current,
}));

let root: Root;
function render() {
  act(() => root.render(<LifeTrackerScreen />));
}
// The top "+" control sits next to the bottom total in the DOM. Match
// individual readouts so those two nodes can't look like a "+2" delta.
function hasDelta(value: string) {
  return Array.from(document.querySelectorAll("*")).some(
    (node) => node.textContent === value,
  );
}
function button(label: string) {
  const el = Array.from(
    document.querySelectorAll<HTMLElement>('[role="button"]'),
  ).find(
    (node) => (node.getAttribute("aria-label") ?? node.textContent) === label,
  );
  if (!el) throw new Error("Missing " + label);
  return el;
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  mocks.file.exists = false;
  mocks.file.create.mockImplementation(() => {
    mocks.file.exists = true;
  });
  mocks.file.write.mockImplementation((data) =>
    mocks.file.textSync.mockReturnValue(data),
  );
  mocks.params.mockReturnValue({});
  mocks.ready.mockReturnValue(true);
  mocks.focused.mockReturnValue(true);
  mocks.tournaments.mockReturnValue({ results: [] });
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test.each([
  "/",
  "/settings",
  "/notifications",
  "/tournaments/ABC123",
  "/notice",
])("native tabs are available on %s", (path) => {
  mocks.path.mockReturnValue(path);
  act(() => root.render(<PlayerTabs />));
  expect(
    Array.from(document.querySelectorAll<HTMLElement>("[data-route]"), (el) => [
      el.dataset.route,
      el.getAttribute("aria-label"),
    ]),
  ).toEqual([
    ["(home)", "Tournament"],
    ["life-tracker", "Life tracker"],
    ["(settings)", "Settings"],
  ]);
  expect(document.querySelector("nav")?.textContent).toBe("");
});

test("reselecting the native Tournament tab keeps the open event on its stack", () => {
  mocks.path.mockReturnValue("/tournaments/ABC123");
  act(() => root.render(<PlayerTabs />));
  expect(
    document
      .querySelector('[data-route="(home)"]')
      ?.getAttribute("data-disable-pop-to-top"),
  ).toBe("true");
});

test.each(["/life-tracker", "/scan", "/join/ABC123"])(
  "native tabs stay out of the full-screen flow on %s",
  (path) => {
    mocks.path.mockReturnValue(path);
    act(() => root.render(<PlayerTabs />));
    expect(document.querySelector("nav")).toBeNull();
  },
);

test("Settings opens account notifications even with a tournament open", () => {
  mocks.viewer.mockReturnValue("ready");
  mocks.user.mockReturnValue({ id: "player", fullName: "Test Player" });
  act(() => root.render(<SettingsScreen />));
  expect(document.body.textContent).toContain("Test Player");
  expect(document.body.textContent).not.toContain("Event notifications");
  mocks.params.mockReturnValue({ code: "ABC123" });
  act(() => root.render(<SettingsScreen />));
  act(() => button("Notifications").click());
  expect(mocks.navigate).toHaveBeenCalledWith({
    pathname: "/notifications",
    params: { scope: "account" },
  });
  act(() => button("Event notifications").click());
  expect(mocks.navigate).toHaveBeenLastCalledWith({
    pathname: "/notifications",
    params: { scope: "event", code: "ABC123" },
  });
  mocks.params.mockReturnValue(mocks.navigate.mock.lastCall![0].params);
  mocks.access.mockReturnValue({ state: "loading" });
  mocks.setParams.mockClear();
  act(() => root.render(<NotificationsScreen />));
  expect(mocks.access).toHaveBeenCalledWith("ABC123", {});
  expect(mocks.setParams).not.toHaveBeenCalled();
});

test("Notifications opens the selected tournament on an event link", () => {
  mocks.viewer.mockReturnValue("ready");
  mocks.user.mockReturnValue({ id: "player" });
  mocks.params.mockReturnValue({ code: "ABC123" });
  mocks.access.mockReturnValue({ state: "loading" });
  act(() => root.render(<NotificationsScreen />));
  expect(mocks.access).toHaveBeenCalledWith("ABC123", {});
});

test("Settings and Notifications stay available to a signed-out player", () => {
  mocks.viewer.mockReturnValue("signedOut");
  act(() => root.render(<SettingsScreen />));
  act(() => button("Notifications").click());
  expect(mocks.navigate).toHaveBeenCalledOnce();
  act(() => root.render(<NotificationsScreen />));
  expect(document.body.textContent).toContain(
    "Sign in to manage notifications.",
  );
});

test.each([1, 2])(
  "Player %i can open and dismiss settings without changing the game",
  (player) => {
    render();
    expect(document.body.textContent).not.toContain("Return to app");
    expect(document.body.textContent).not.toContain("Reset");
    act(() => button(`Player ${player} settings`).click());
    expect(document.body.textContent).toContain(`Player ${player}`);
    act(() => button("Reset").click());
    expect(document.body.textContent).toContain(
      "Both players will start at 20 life.",
    );
    act(() => button("Cancel").click());
    expect(document.body.textContent).toContain("Return to app");
    act(() => button("Close settings").click());
    expect(document.body.textContent).not.toContain("Reset");
    expect(mocks.file.write).not.toHaveBeenCalled();
    expect(mocks.back).not.toHaveBeenCalled();
  },
);

test("Return to app follows tab history and falls back to Home on a direct link", () => {
  mocks.canGoBack.mockReturnValue(true);
  render();
  act(() => button("Player 2 settings").click());
  act(() => button("Return to app").click());
  expect(mocks.back).toHaveBeenCalledOnce();
  expect(document.body.textContent).not.toContain("Return to app");
  mocks.canGoBack.mockReturnValue(false);
  act(() => button("Player 1 settings").click());
  act(() => button("Return to app").click());
  expect(mocks.reset).toHaveBeenCalledWith({
    index: 0,
    routes: [{ name: "(home)" }],
  });
});

test("cold links show the requested event before navigation is ready to consume the code", () => {
  mocks.params.mockReturnValue({ code: "ABC123" });
  mocks.access.mockReturnValue({ state: "loading" });
  mocks.ready.mockReturnValue(false);
  const show = () =>
    act(() =>
      root.render(
        <TabTournamentProvider>
          <LifeTrackerScreen />
        </TabTournamentProvider>,
      ),
    );
  show();
  expect(mocks.access).toHaveBeenCalledWith("ABC123", {});
  expect(mocks.setParams).not.toHaveBeenCalled();
  mocks.ready.mockReturnValue(true);
  show();
  expect(mocks.setParams).toHaveBeenCalledWith({ code: undefined });
  mocks.params.mockReturnValue({});
  mocks.access.mockClear();
  show();
  expect(mocks.access).toHaveBeenCalledWith("ABC123", {});
});

test("the tracker uses the open tournament until the list regains focus", () => {
  function Event() {
    usePublishTabTournament("ABC123");
    return null;
  }
  function show(screen: ReactNode) {
    act(() =>
      root.render(<TabTournamentProvider>{screen}</TabTournamentProvider>),
    );
  }
  mocks.viewer.mockReturnValue("signedOut");
  mocks.access.mockReturnValue({ state: "loading" });
  show(<Event />);
  show(<NotificationsScreen />);
  show(<LifeTrackerScreen />);
  expect(mocks.access).toHaveBeenCalledWith("ABC123", {});
  mocks.params.mockReturnValue({ code: "DEF456" });
  show(<NotificationsScreen />);
  expect(mocks.setParams).toHaveBeenCalledWith({ scope: "event" });
  mocks.params.mockReturnValue({});
  show(<LifeTrackerScreen />);
  expect(mocks.access).toHaveBeenLastCalledWith("DEF456", {});
  mocks.viewer.mockReturnValue("ready");
  show(<Notice />);
  expect(document.body.textContent).toContain("no longer available");
  mocks.access.mockClear();
  show(<LifeTrackerScreen />);
  expect(mocks.access).not.toHaveBeenCalled();
  show(<Event />);
  mocks.viewer.mockReturnValue("signedOut");
  show(<HomeScreen />);
  mocks.access.mockClear();
  show(<LifeTrackerScreen />);
  expect(mocks.access).not.toHaveBeenCalled();
  expect(mocks.tournaments).toHaveBeenCalledWith({
    lifecycles: ["in_progress"],
  });
});

test("without an event, both sides count rapid taps, save locally and resume", () => {
  render();
  expect(mocks.access).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("20");
  expect(mocks.file.write).not.toHaveBeenCalled();
  act(() => {
    button("Decrease top life").click();
    button("Decrease top life").click();
    button("Increase bottom life").click();
  });
  expect(hasDelta("-2")).toBe(true);
  expect(hasDelta("+1")).toBe(true);
  act(() => {
    vi.advanceTimersByTime(2000);
  });
  expect(hasDelta("-2")).toBe(false);
  expect(hasDelta("+1")).toBe(false);
  act(() => root.render(null));
  render();
  expect(document.body.textContent).toContain("18");
  expect(document.body.textContent).toContain("21");
  act(() => button("Player 2 settings").click());
  act(() => button("Reset").click());
  expect(JSON.parse(mocks.file.textSync())).toEqual({ top: 18, bottom: 21 });
  act(() => button("Reset both players").click());
  expect(document.body.textContent).not.toContain("Reset");
  expect(JSON.parse(mocks.file.textSync())).toEqual({ top: 20, bottom: 20 });
  expect(hasDelta("+2")).toBe(false);
  expect(hasDelta("-1")).toBe(false);
});

test("returning to a tracker under another screen keeps both players' latest taps", () => {
  render();
  act(() => button("Decrease top life").click());
  const container = document.body.appendChild(document.createElement("div"));
  const second = createRoot(container);
  act(() => second.render(<LifeTrackerScreen />));
  const increase = container.querySelector<HTMLElement>(
    '[aria-label="Increase bottom life"]',
  );
  expect(increase).toBeTruthy();
  act(() => increase!.click());
  act(() => second.unmount());
  expect(document.body.textContent).toContain("21");
  act(() => button("Decrease top life").click());
  expect(JSON.parse(mocks.file.textSync())).toEqual({ top: 18, bottom: 21 });
});

test("a corrupt save or failed write leaves counting usable", () => {
  mocks.file.exists = true;
  mocks.file.textSync.mockReturnValue('{"top":"bad","bottom":17}');
  mocks.file.write.mockImplementationOnce(() => {
    throw new Error();
  });
  render();
  act(() => button("Decrease bottom life").click());
  expect(document.body.textContent).toContain("19");
  expect(document.body.textContent).toContain("Couldn’t save");
  act(() => button("Increase top life").click());
  expect(document.body.textContent).not.toContain("Couldn’t save");
  expect(JSON.parse(mocks.file.textSync())).toEqual({ top: 21, bottom: 19 });
});

test("Home looks past an idle first page and stops at the first active clock", () => {
  const loadMore = vi.fn();
  const results = [
    {
      registration: { entryStatus: "pending" },
      tournament: { publicCode: "WAIT" },
    },
    {
      registration: {
        entryStatus: "confirmed",
        participationStatus: "dropped",
      },
      tournament: { publicCode: "DROP" },
    },
    {
      registration: {
        entryStatus: "confirmed",
        participationStatus: "active",
      },
      tournament: { publicCode: "IDLE" },
    },
    {
      registration: {
        entryStatus: "confirmed",
        participationStatus: "active",
      },
      tournament: { publicCode: "LIVE" },
    },
  ];
  mocks.tournaments.mockReturnValue({
    results: results.slice(0, 3),
    status: "CanLoadMore",
    loadMore,
  });
  const idle = {
    state: "ready",
    registration: { _id: "other" },
    event: { tournament: { _id: "idle" } },
  };
  const live = {
    state: "ready",
    registration: { _id: "seat" },
    event: {
      tournament: {
        _id: "event",
        roundTimer: { kind: "paused", remainingMs: 60000 },
      },
    },
  };
  mocks.access.mockImplementation((code) => (code === "IDLE" ? idle : live));
  mocks.current.mockReturnValue({
    myRegistrationId: "seat",
    myRegistrationStatus: "active",
    kind: "match",
    match: { timeExtension: { extensionMs: 300000, overtimeCreditMs: 0 } },
  });
  render();
  expect(mocks.access).toHaveBeenNthCalledWith(1, "IDLE", {});
  expect(loadMore).toHaveBeenCalledTimes(1);
  mocks.tournaments.mockReturnValue({
    results,
    status: "CanLoadMore",
    loadMore,
  });
  render();
  expect(loadMore).toHaveBeenCalledTimes(1);
  expect(mocks.access).toHaveBeenCalledWith("LIVE", {});
  expect(document.body.textContent).toContain("Paused · 6:00 · +5 min");
  act(() => button("Decrease bottom life").click());
  mocks.access.mockReturnValue({ state: "notRegistered" });
  mocks.current.mockReturnValue(undefined);
  render();
  expect(mocks.current).toHaveBeenLastCalledWith(null);
  expect(document.body.textContent).not.toContain("6:00");
  expect(document.body.textContent).toContain("19");
});

test("Match follows its specific event and updates through overtime", () => {
  mocks.params.mockReturnValue({ code: "SECOND" });
  mocks.access.mockReturnValue({
    state: "ready",
    registration: { _id: "seat" },
    event: {
      tournament: {
        _id: "event",
        roundTimer: { kind: "running", endsAt: Date.now() + 2000 },
      },
    },
  });
  mocks.current.mockReturnValue({
    myRegistrationId: "seat",
    myRegistrationStatus: "active",
    kind: "player_meeting",
  });
  render();
  expect(mocks.tournaments).not.toHaveBeenCalled();
  expect(mocks.access).toHaveBeenCalledWith("SECOND", {});
  expect(document.body.textContent).toContain("0:02");
  act(() => {
    vi.advanceTimersByTime(3000);
  });
  expect(document.body.textContent).toContain("+0:01");
});
