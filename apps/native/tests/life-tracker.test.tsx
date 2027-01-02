import { act, useContext, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Animated, AppState, Easing, Platform } from "react-native";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { ledger } from "@/lib/life-history";
import PlayerTabs from "@/app/(tabs)/_layout";
import {
  TabTournamentProvider,
  usePublishTabTournament,
} from "@/lib/tab-tournament";
import { TrackerMenuContext } from "@/lib/tracker-menu";
import Notice from "@/app/(tabs)/(home)/notice";
import HomeScreen from "@/app/(tabs)/(home)/index";
import LifeTrackerScreen from "@/app/(tabs)/life-tracker";
import SettingsScreen from "@/app/(tabs)/(settings)/settings";
import NotificationsScreen from "@/app/(tabs)/(settings)/notifications";

vi.mock("@/lib/player-connection", () => ({
  usePlayerConnection: () => mocks.network(),
}));
const mocks = vi.hoisted(() => ({
  pointerInside: vi.fn(() => true),
  network: vi.fn(),
  archives: new Map<string, string>(),
  backup: {
    exists: false,
    create: vi.fn(),
    textSync: vi.fn(),
    writeSync: vi.fn(),
  },
  file: {
    exists: false,
    create: vi.fn(),
    textSync: vi.fn(),
    writeSync: vi.fn(),
  },
  params: vi.fn(),
  path: vi.fn(),
  focused: vi.fn(),
  ready: vi.fn(),
  play: () => {},
  menu: undefined as unknown,
  back: vi.fn(),
  canGoBack: vi.fn(),
  reset: vi.fn(),
  setParams: vi.fn(),
  navigate: vi.fn(),
  push: vi.fn(),
  user: vi.fn(),
  signOut: vi.fn(),
  viewer: vi.fn(),
  tournaments: vi.fn(),
  access: vi.fn(),
  current: vi.fn(),
  connections: vi.fn(),
}));
vi.mock("convex/react", async (original) => ({
  ...(await original<typeof import("convex/react")>()),
  useQuery: () => null,
  useConvexConnectionState: () => ({
    isWebSocketConnected: true,
    connectionCount: mocks.connections(),
  }),
}));
vi.mock("@/app/(tabs)/(home)/tournaments/[code]", () => ({
  EventScreen: () => null,
}));
vi.mock("expo-file-system", () => ({
  Paths: { document: "documents" },
  File: class {
    constructor(_directory: unknown, name: string) {
      if (name === "life-totals-backup.json") return mocks.backup;
      if (name !== "life-totals.json")
        return {
          exists: mocks.archives.has(name),
          create: () => {},
          textSync: () => mocks.archives.get(name),
          writeSync: (data: string) => mocks.archives.set(name, data),
        };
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
      push: mocks.push,
    }),
  };
});
vi.mock("expo-router/native-tabs", () => {
  const Trigger = Object.assign(
    ({
      name,
      accessibilityLabel,
      children,
      listeners,
      disablePopToTop,
    }: {
      name: string;
      accessibilityLabel: string;
      children: ReactNode;
      listeners?: { tabPress: () => void };
      disablePopToTop?: boolean;
    }) => (
      <button
        data-route={name}
        aria-label={accessibilityLabel}
        data-disable-pop-to-top={disablePopToTop}
        onClick={listeners?.tabPress}
      >
        {children}
      </button>
    ),
    {
      Icon: () => null,
      Label: ({ hidden, children }: { hidden?: boolean; children?: string }) =>
        hidden ? null : (children ?? "Visible label"),
    },
  );
  return {
    NativeTabs: Object.assign(
      function Tabs({
        hidden,
        children,
      }: {
        hidden: boolean;
        children: ReactNode;
      }) {
        const menu = useContext(TrackerMenuContext);
        mocks.menu = menu;
        mocks.play = menu.play;
        // Tab screens stay mounted once the player has opened them.
        const onTracker = mocks.path() === "/life-tracker";
        const [opened, setOpened] = useState(onTracker);
        if (onTracker && !opened) setOpened(true);
        return (
          <>
            {opened && <LifeTrackerScreen />}
            {!hidden && <nav>{children}</nav>}
          </>
        );
      },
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
  useClerk: () => ({ signOut: mocks.signOut }),
}));
vi.mock("@/lib/notification-device", () => ({}));
vi.mock("@clerk/expo/native-components", () => ({
  AuthView: () => <input aria-label="Clerk sign-in" />,
  UserProfileView: () => <input aria-label="Clerk verification" />,
}));
vi.mock("expo-symbols", () => ({ SymbolView: vi.fn(() => null) }));
vi.mock("@/components/brand-mark", () => ({ BrandMark: () => null }));
vi.mock("@/components/unverified-viewer-actions", () => ({
  UnverifiedViewerActions: () => null,
}));
vi.mock("expo-keep-awake", () => ({ useKeepAwake: vi.fn() }));
vi.mock("react-native-gesture-handler", async () => {
  const { Pressable, View } = await import("react-native");
  return {
    GestureHandlerRootView: View,
    RectButton: ({
      children,
      onPress,
    }: {
      children: ReactNode;
      onPress: (inside: boolean) => void;
    }) => (
      <Pressable onPress={() => onPress(mocks.pointerInside())}>
        {children}
      </Pressable>
    ),
  };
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

let appState: Set<(state: string) => void>;
// Taps wait for a pause before they are written. Leaving the app doesn't.
function leave(state = "background") {
  act(() => appState.forEach((change) => change(state)));
}

// What is on disk once the player has left the app.
function savedGame() {
  leave();
  const main = JSON.parse(mocks.file.textSync());
  const backup = mocks.backup.exists && JSON.parse(mocks.backup.textSync());
  return backup && backup.revision > (main.revision ?? 1)
    ? backup.current
    : main.current;
}

function savedTotals() {
  return ledger(savedGame()).at(-1)!.totals;
}

let root: Root;
function visit(path: string) {
  mocks.path.mockReturnValue(path);
  mocks.focused.mockReturnValue(path === "/life-tracker");
  act(() => root.render(<PlayerTabs />));
}
// Most tests begin at the counters, before anything has been saved.
function render() {
  visit("/life-tracker");
  act(() => mocks.play());
}
function PlayingTracker({ bottomInset = 32 }: { bottomInset?: number }) {
  return (
    <TrackerMenuContext
      value={{
        side: null,
        select: () => {},
        playing: true,
        play: () => {},
        bottomInset,
      }}
    >
      <LifeTrackerScreen />
    </TrackerMenuContext>
  );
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
function blocked(label: string) {
  for (let el: HTMLElement | null = button(label); el; el = el.parentElement)
    if (getComputedStyle(el).pointerEvents === "none") return true;
  return false;
}
function openHistory(player: 1 | 2) {
  act(() => button(`Player ${player} settings`).click());
  act(() => button("Life history").click());
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  mocks.network.mockReturnValue({
    live: true,
    scope: "test-session",
    subject: "a",
    status: "live",
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  appState = new Set();
  vi.spyOn(AppState, "addEventListener").mockImplementation(
    (_event, change) => {
      appState.add(change as (state: string) => void);
      return {
        remove: () => appState.delete(change as (state: string) => void),
      } as ReturnType<typeof AppState.addEventListener>;
    },
  );
  mocks.archives.clear();
  for (const file of [mocks.file, mocks.backup]) {
    file.exists = false;
    file.create.mockImplementation(() => {
      file.exists = true;
    });
    file.writeSync.mockImplementation((data) =>
      file.textSync.mockReturnValue(data),
    );
  }
  mocks.params.mockReturnValue({});
  mocks.ready.mockReturnValue(true);
  mocks.focused.mockReturnValue(true);
  mocks.connections.mockReturnValue(1);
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

test.each(["/scan", "/join/ABC123"])(
  "native tabs stay out of the full-screen flow on %s",
  (path) => {
    mocks.path.mockReturnValue(path);
    act(() => root.render(<PlayerTabs />));
    expect(document.querySelector("nav")).toBeNull();
  },
);

test("an open iOS profile survives a same-session refresh and closes on disconnection", () => {
  const original = Platform.OS;
  Object.assign(Platform, { OS: "ios" });
  try {
    mocks.viewer.mockReturnValue("ready");
    mocks.user.mockReturnValue({ id: "a", fullName: "Alice" });
    const show = () => act(() => root.render(<SettingsScreen />));
    const profile = () =>
      document.querySelector('[aria-label="Clerk verification"]');
    show();
    act(() => button("Manage account, Alice").click());
    const sheet = profile();
    expect(sheet).toBeTruthy();
    mocks.network.mockReturnValue({
      live: false,
      scope: "test-session",
      subject: "a",
      status: "checking",
    });
    mocks.viewer.mockReturnValue("unverified");
    show();
    expect(profile()).toBe(sheet);
    expect(document.body.textContent).toContain(
      "Checking connection and access",
    );
    expect(document.body.textContent).not.toMatch(
      /Manage account|couldn’t verify your account/,
    );
    mocks.viewer.mockReturnValue("ready");
    mocks.network.mockReturnValue({
      live: true,
      scope: "test-session",
      subject: "a",
      status: "live",
    });
    show();
    expect(profile()).toBe(sheet);
    mocks.network.mockReturnValue({
      live: false,
      scope: "test-session",
      subject: "a",
      status: "offline",
    });
    show();
    expect(profile()).toBeNull();
    expect(document.body.textContent).not.toContain("Alice");
  } finally {
    Object.assign(Platform, { OS: original });
  }
});

test("Android account details close on disconnect, account replacement and sign-out", () => {
  const original = Platform.OS;
  Object.assign(Platform, { OS: "android" });
  try {
    const show = () => act(() => root.render(<SettingsScreen />));
    const account = (id: string) => {
      mocks.user.mockReturnValue({
        id,
        fullName: id,
        primaryEmailAddress: { emailAddress: id + "@example.test" },
      });
      mocks.network.mockReturnValue({
        live: true,
        scope: id,
        subject: id,
        status: "live",
      });
      show();
    };
    const open = (id: string) => {
      act(() => button("Account details, " + id).click());
      expect(document.body.textContent).toContain(id + "@example.test");
    };
    mocks.viewer.mockReturnValue("ready");
    account("Alice");
    open("Alice");
    mocks.network.mockReturnValue({
      live: false,
      scope: "Alice",
      subject: "Alice",
      status: "offline",
    });
    show();
    expect(document.body.textContent).not.toMatch(/Alice|Sign out/);
    account("Alice");
    expect(document.body.textContent).not.toContain("@example.test");
    open("Alice");
    account("Bob");
    expect(document.body.textContent).not.toMatch(
      /Alice|@example.test|Sign out/,
    );
    open("Bob");
    mocks.signOut.mockResolvedValue(undefined);
    act(() => button("Sign out").click());
    expect(mocks.signOut).toHaveBeenCalledOnce();
    expect(document.body.textContent).not.toContain("@example.test");
    open("Bob");
    mocks.viewer.mockReturnValue("signedOut");
    mocks.network.mockReturnValue({
      live: true,
      scope: "public",
      subject: null,
      status: "live",
    });
    show();
    expect(document.body.textContent).not.toMatch(/Bob|@example.test|Sign out/);
  } finally {
    Object.assign(Platform, { OS: original });
  }
});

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
  expect(mocks.access).toHaveBeenCalledWith("ABC123", {}, undefined);
  expect(mocks.setParams).not.toHaveBeenCalled();
});

test("Notifications opens the selected tournament on an event link", () => {
  mocks.viewer.mockReturnValue("ready");
  mocks.user.mockReturnValue({ id: "player" });
  mocks.params.mockReturnValue({ code: "ABC123" });
  mocks.access.mockReturnValue({ state: "loading" });
  act(() => root.render(<NotificationsScreen />));
  expect(mocks.access).toHaveBeenCalledWith("ABC123", {}, undefined);
});

test("Settings and Notifications stay available to a signed-out player", () => {
  mocks.viewer.mockReturnValue("signedOut");
  mocks.network.mockReturnValue({
    live: true,
    scope: "public",
    subject: null,
    status: "live",
  });
  act(() => root.render(<SettingsScreen />));
  act(() => button("Notifications").click());
  expect(mocks.navigate).toHaveBeenCalledOnce();
  act(() => root.render(<NotificationsScreen />));
  expect(document.body.textContent).toContain(
    "Sign in to manage notifications.",
  );
});

test.each([
  { name: "Notifications", Screen: NotificationsScreen },
  { name: "Notice", Screen: Notice },
])(
  "$name closes an open sign-in sheet offline and offers a fresh sign-in on return",
  ({ Screen }) => {
    mocks.viewer.mockReturnValue("signedOut");
    // A pending Clerk task can have a user before sign-in completes.
    mocks.user.mockReturnValue({ id: "pending" });
    function show(live: boolean) {
      mocks.network.mockReturnValue({
        live,
        scope: "public",
        subject: null,
        status: live ? "live" : "offline",
      });
      act(() => root.render(<Screen />));
    }
    const sheet = () => document.querySelector('[aria-label="Clerk sign-in"]');
    show(true);
    act(() => button("Sign in").click());
    expect(sheet()).not.toBeNull();
    show(false);
    expect(sheet()).toBeNull();
    expect(document.body.textContent).toContain("Offline");
    expect(document.body.textContent).not.toContain("Sign in");
    show(true);
    expect(sheet()).toBeNull();
    act(() => button("Sign in").click());
    expect(sheet()).not.toBeNull();
  },
);

test.each([1, 2])(
  "Player %i can open and dismiss settings without changing the game",
  (player) => {
    render();
    expect(document.body.textContent).not.toContain("Return to app");
    expect(document.body.textContent).not.toContain("Reset");
    act(() => button(`Player ${player} settings`).click());
    expect(document.body.textContent).toContain(`Player ${player}`);
    expect(document.querySelectorAll("nav [aria-label]")).toHaveLength(3);
    act(() => button("Reset").click());
    expect(document.body.textContent).toContain(
      "Both players will start at 20 life.",
    );
    act(() => button("Cancel").click());
    expect(document.body.textContent).toContain("Return to app");
    act(() => button("Close settings").click());
    expect(document.querySelector("nav")).toBeNull();
    expect(document.body.textContent).not.toContain("Reset");
    expect(mocks.file.writeSync).not.toHaveBeenCalled();
    expect(mocks.back).not.toHaveBeenCalled();
  },
);

test.each(["backdrop", "reselect"])(
  "tracker %s dismisses the menu and tabs without changing life",
  (action) => {
    render();
    act(() => button("Decrease top life").click());
    act(() => button("Player 2 settings").click());
    act(() => button("Reset").click());
    expect(document.body.textContent).toContain("Reset both players");
    act(() => {
      if (action === "reselect")
        document
          .querySelector<HTMLElement>('[data-route="life-tracker"]')!
          .click();
      else
        document
          .querySelector<HTMLElement>('[data-testid="tracker-menu-backdrop"]')!
          .click();
    });
    expect(document.querySelector("nav")).toBeNull();
    expect(document.body.textContent).not.toContain("Reset both players");
    expect(savedTotals()).toEqual({ top: 19, bottom: 20 });
    expect(mocks.file.writeSync).toHaveBeenCalledOnce();
    expect(mocks.back).not.toHaveBeenCalled();
  },
);

test("the tabs stay beside the dimmed counters until a new game begins", () => {
  visit("/life-tracker");
  expect(document.querySelectorAll("nav [aria-label]")).toHaveLength(3);
  expect(document.body.textContent).not.toContain("Continue");
  expect(blocked("Player 1 settings")).toBe(true);
  act(() => button("New game").click());
  expect(document.querySelector("nav")).toBeNull();
  expect(document.body.textContent).not.toContain("New game");
  expect(blocked("Player 1 settings")).toBe(false);
  expect(mocks.archives.size).toBe(0);
  expect(savedTotals()).toEqual({ top: 20, bottom: 20 });
});

test("leaving mid-game dims the counters until the player continues", () => {
  render();
  act(() => button("Decrease top life").click());
  openHistory(2);
  act(() => button("Player 1 settings").click());
  visit("/settings");
  visit("/life-tracker");
  expect(document.body.textContent).not.toContain("Life history");
  expect(document.querySelector("nav")).toBeTruthy();
  expect(document.body.textContent).not.toContain("Return to app");
  // The dimmed counters still show the score being continued.
  expect(document.body.textContent).toContain("19");
  act(() => button("Continue").click());
  expect(document.querySelector("nav")).toBeNull();
  expect(savedTotals()).toEqual({ top: 19, bottom: 20 });
  expect(mocks.archives.size).toBe(0);
});

test("a new game over the dimmed counters archives the one in progress", () => {
  render();
  act(() => button("Decrease top life").click());
  visit("/");
  visit("/life-tracker");
  act(() => button("New game").click());
  expect(savedTotals()).toEqual({ top: 20, bottom: 20 });
  expect(mocks.archives.size).toBe(1);
  openHistory(2);
  act(() => button("Previous game").click());
  expect(
    document.querySelector('[aria-label*="Player 2 at 19, Player 1 at 20"]'),
  ).toBeTruthy();
});

test("the fading choice absorbs taps and follows the new game if the player leaves early", () => {
  render();
  act(() => button("Decrease top life").click());
  visit("/");
  visit("/life-tracker");
  const stop = vi.fn();
  let finish: ((result: { finished: boolean }) => void) | undefined;
  const timing = vi.spyOn(Animated, "timing").mockReturnValue({
    start: (done) => (finish = done),
    stop,
    reset: () => {},
  } as Animated.CompositeAnimation);
  // A second finger on New game doesn't discard the game being continued.
  act(() => button("Continue").click());
  act(() => button("New game").click());
  expect(savedTotals()).toEqual({ top: 19, bottom: 20 });
  visit("/");
  visit("/life-tracker");
  const scrim = button("New game").parentElement!;
  act(() => button("New game").click());
  expect(timing).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ toValue: 0, duration: 240 }),
  );
  // Both buttons stay in place for the fade, but only the scrim takes taps.
  expect(blocked("Continue")).toBe(true);
  expect(blocked("New game")).toBe(true);
  expect(getComputedStyle(scrim).pointerEvents).toBe("auto");

  visit("/");
  expect(stop).toHaveBeenCalled();
  visit("/life-tracker");
  expect(document.body.textContent).not.toContain("Continue");
  expect(blocked("New game")).toBe(false);
  // The interrupted fade may have left the first scrim partly transparent.
  expect(scrim.isConnected).toBe(false);
  act(() => button("New game").click());
  act(() => finish!({ finished: true }));
  expect(document.body.textContent).not.toContain("New game");
  timing.mockRestore();
});

test("Player 1's total ignores the tab bar's inset", () => {
  act(() => root.render(<PlayingTracker bottomInset={10} />));
  const readouts = Array.from(
    document.querySelectorAll<HTMLElement>("*"),
  ).filter((el) => !el.children.length && el.textContent === "20");
  expect(
    readouts.map((el) => getComputedStyle(el.parentElement!).marginBottom),
  ).toEqual(["44px", "10px"]);
});

test("a linked event is remembered even if the player leaves without starting", () => {
  mocks.params.mockReturnValue({ code: "ABC123" });
  mocks.access.mockReturnValue({ state: "loading" });
  visit("/life-tracker");
  expect(mocks.setParams).toHaveBeenCalledWith({ code: undefined });
  expect(mocks.access).not.toHaveBeenCalled();
  mocks.params.mockReturnValue({});
  visit("/settings");
  render();
  expect(mocks.access).toHaveBeenCalledWith("ABC123", {});
});

test("Return to app follows tab history and falls back to Home on a direct link", () => {
  mocks.canGoBack.mockReturnValue(true);
  render();
  act(() => button("Player 2 settings").click());
  act(() => button("Return to app").click());
  expect(mocks.back).toHaveBeenCalledOnce();
  // The bar must not start hiding before the route changes.
  expect(document.querySelector("nav")).toBeTruthy();
  visit("/");
  expect(document.body.textContent).not.toContain("Return to app");
  mocks.canGoBack.mockReturnValue(false);
  render();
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
          <PlayingTracker />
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

test("a focused cold tracker link waits for identity before consuming its tournament code", () => {
  mocks.params.mockReturnValue({ code: "ABC123" });
  mocks.access.mockReturnValue({ state: "loading" });
  mocks.network.mockReturnValue({
    live: false,
    scope: null,
    status: "checking",
  });
  const show = () =>
    act(() =>
      root.render(
        <TabTournamentProvider>
          <PlayingTracker />
        </TabTournamentProvider>,
      ),
    );
  show();
  expect(mocks.setParams).not.toHaveBeenCalled();
  expect(mocks.access).not.toHaveBeenCalled();
  mocks.network.mockReturnValue({
    live: true,
    scope: "verified",
    status: "live",
  });
  show();
  expect(mocks.setParams).toHaveBeenCalledWith({ code: undefined });
  mocks.params.mockReturnValue({});
  mocks.access.mockClear();
  show();
  expect(mocks.access).toHaveBeenCalledWith("ABC123", {});
  expect(mocks.tournaments).not.toHaveBeenCalled();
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
  show(<PlayingTracker />);
  expect(mocks.access).toHaveBeenCalledWith("ABC123", {});
  mocks.params.mockReturnValue({ code: "DEF456" });
  show(<NotificationsScreen />);
  expect(mocks.setParams).toHaveBeenCalledWith({ scope: "event" });
  mocks.params.mockReturnValue({});
  show(<PlayingTracker />);
  expect(mocks.access).toHaveBeenLastCalledWith("DEF456", {});
  mocks.viewer.mockReturnValue("ready");
  show(<Notice />);
  expect(document.body.textContent).toContain("no longer available");
  mocks.access.mockClear();
  show(<PlayingTracker />);
  expect(mocks.access).not.toHaveBeenCalled();
  show(<Event />);
  mocks.viewer.mockReturnValue("signedOut");
  show(<HomeScreen />);
  mocks.access.mockClear();
  show(<PlayingTracker />);
  expect(mocks.access).not.toHaveBeenCalled();
  expect(mocks.tournaments).toHaveBeenCalledWith({
    lifecycles: ["in_progress"],
  });
});

test("releasing outside a life button leaves both totals and history untouched", () => {
  render();
  mocks.pointerInside.mockReturnValueOnce(false).mockReturnValueOnce(false);
  act(() => button("Decrease top life").click());
  act(() => button("Increase bottom life").click());
  expect(mocks.file.writeSync).not.toHaveBeenCalled();
  expect(mocks.backup.writeSync).not.toHaveBeenCalled();

  act(() => button("Increase bottom life").click());
  expect(savedTotals()).toEqual({ top: 20, bottom: 21 });
  expect(savedGame().changes).toHaveLength(1);
});

test("without an event, both sides count rapid taps, save locally and resume", () => {
  render();
  expect(mocks.access).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("20");
  expect(mocks.file.writeSync).not.toHaveBeenCalled();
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
  expect(savedTotals()).toEqual({ top: 18, bottom: 21 });
  act(() => button("Reset both players").click());
  expect(document.body.textContent).not.toContain("Reset");
  expect(savedTotals()).toEqual({ top: 20, bottom: 20 });
  expect(hasDelta("+2")).toBe(false);
  expect(hasDelta("-1")).toBe(false);
});

test("returning to a tracker under another screen keeps both players' latest taps", () => {
  render();
  act(() => button("Decrease top life").click());
  const container = document.body.appendChild(document.createElement("div"));
  const second = createRoot(container);
  act(() => second.render(<PlayingTracker />));
  const increase = container.querySelector<HTMLElement>(
    '[aria-label="Increase bottom life"]',
  );
  expect(increase).toBeTruthy();
  act(() => increase!.click());
  act(() => second.unmount());
  expect(document.body.textContent).toContain("21");
  act(() => button("Decrease top life").click());
  expect(savedTotals()).toEqual({ top: 18, bottom: 21 });
});

test("rapid taps are written once, after a pause", () => {
  render();
  const tap = () => act(() => button("Decrease top life").click());
  const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
  tap();
  wait(200);
  tap();
  wait(299);
  expect(mocks.file.writeSync).not.toHaveBeenCalled();
  wait(1);
  expect(mocks.file.writeSync).toHaveBeenCalledOnce();
  expect(savedTotals()).toEqual({ top: 18, bottom: 20 });
  // Nothing new to save on the way out.
  expect(mocks.backup.writeSync).not.toHaveBeenCalled();
});

test("taps that never pause are still written every two seconds", () => {
  render();
  for (let i = 0; i < 10; i++) {
    act(() => button("Decrease top life").click());
    act(() => vi.advanceTimersByTime(200));
  }
  expect(mocks.file.writeSync).toHaveBeenCalledOnce();
});

test.each(["inactive", "background"])(
  "a tap just before the app goes %s is saved",
  (state) => {
    render();
    act(() => button("Decrease top life").click());
    leave(state);
    expect(mocks.file.writeSync).toHaveBeenCalledOnce();
    expect(JSON.parse(mocks.file.textSync()).current.changes).toMatchObject([
      { side: "top", delta: -1 },
    ]);
  },
);

test("leaving the app retries a save that failed", () => {
  render();
  mocks.file.writeSync.mockImplementationOnce(() => {
    throw new Error("Disk full");
  });
  act(() => button("Decrease top life").click());
  act(() => vi.advanceTimersByTime(300));
  expect(document.body.textContent).toContain("19");
  leave("background");
  expect(mocks.file.writeSync).toHaveBeenCalledTimes(2);
  expect(savedTotals()).toEqual({ top: 19, bottom: 20 });
});

test("closing the tracker saves the last tap and stops listening", () => {
  render();
  act(() => button("Decrease top life").click());
  act(() => root.render(null));
  expect(mocks.file.writeSync).toHaveBeenCalledOnce();
  expect(appState.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

test("a tap re-renders only the half it changes", async () => {
  const gear = vi.mocked((await import("expo-symbols")).SymbolView);
  render();
  const sides = () => gear.mock.calls.length;
  const before = sides();
  act(() => button("Decrease top life").click());
  expect(sides() - before).toBe(1);
});

test("a corrupt save or failed write leaves counting usable", () => {
  mocks.file.exists = true;
  mocks.file.textSync.mockReturnValue('{"top":"bad","bottom":17}');
  mocks.file.writeSync.mockImplementationOnce(() => {
    throw new Error();
  });
  render();
  act(() => button("Decrease bottom life").click());
  expect(document.body.textContent).toContain("19");
  leave();
  expect(document.body.textContent).toContain("Couldn’t save");
  act(() => button("Increase top life").click());
  leave();
  expect(document.body.textContent).not.toContain("Couldn’t save");
  expect(savedTotals()).toEqual({ top: 21, bottom: 19 });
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
  expect(mocks.current).toHaveBeenLastCalledWith(null, 1);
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

test("the clock shares the match screen's subscription and returns after a reconnect", () => {
  mocks.params.mockReturnValue({ code: "SECOND" });
  const seat = (id: string) => ({
    state: "ready",
    registration: { _id: id },
    event: {
      tournament: {
        _id: "event",
        roundTimer: { kind: "running", endsAt: Date.now() + 90_000 },
      },
    },
  });
  const match = {
    myRegistrationId: "seat",
    myRegistrationStatus: "active",
    kind: "player_meeting",
  };
  mocks.access.mockReturnValue(seat("seat"));
  mocks.current.mockReturnValue(match);
  render();
  // The match screen passes the same event and observation
  // (tournaments/[code].tsx), so Convex keeps one subscription for both.
  expect(mocks.current).toHaveBeenLastCalledWith("event", 1);
  expect(document.body.textContent).toContain("1:30");

  // Offline, then connected but still checking the session: no clock.
  const network = { scope: "test-session", subject: "a" };
  for (const status of ["offline", "checking"]) {
    if (status === "checking") mocks.connections.mockReturnValue(2);
    mocks.network.mockReturnValue({ ...network, live: false, status });
    visit("/life-tracker");
    expect(document.body.textContent).not.toContain("1:30");
  }
  mocks.network.mockReturnValue({ ...network, live: true, status: "live" });
  visit("/life-tracker");
  expect(mocks.current).toHaveBeenLastCalledWith("event", 2);
  expect(document.body.textContent).toContain("1:30");

  // The fresh match decides: a player who has left loses the clock.
  mocks.current.mockReturnValue({ ...match, myRegistrationStatus: "dropped" });
  visit("/life-tracker");
  expect(document.body.textContent).not.toContain("1:30");
});

test("a correction restarts the two-second window and survives a reload as one change", () => {
  render();
  const tap = (label: string) => act(() => button(label).click());
  tap("Decrease bottom life");
  tap("Decrease bottom life");
  tap("Decrease bottom life");
  act(() => vi.advanceTimersByTime(1999));
  tap("Increase bottom life");
  expect(hasDelta("-2")).toBe(true);
  act(() => vi.advanceTimersByTime(1999));
  expect(hasDelta("-2")).toBe(true);
  act(() => vi.advanceTimersByTime(1));
  expect(hasDelta("-2")).toBe(false);
  tap("Increase bottom life");
  const { changes } = savedGame();
  expect(changes).toMatchObject([
    { side: "bottom", delta: -2, directions: [-1, -1, -1, 1] },
    { side: "bottom", delta: 1 },
  ]);
  expect(changes[0].taps[3] - changes[0].taps[0]).toBe(1999);
  expect(document.body.textContent).not.toContain("→");
  expect(document.body.textContent).not.toContain("Life history");
  act(() => root.render(null));
  render();
  openHistory(1);
  expect(
    document.querySelector('[aria-label*="Player 1 -2, Player 1 at 18"]'),
  ).toBeTruthy();
  expect(
    document.querySelector('[aria-label*="Player 1 +1, Player 1 at 19"]'),
  ).toBeTruthy();
});

test("the fade restarts on correction and resumes with only the time left after review", ({
  onTestFinished,
}) => {
  // React Native Web jumps to the final frame in tests.
  const timing = vi.spyOn(Animated, "timing");
  onTestFinished(() => {
    timing.mockRestore();
  });
  render();
  const tap = (label: string) => act(() => button(label).click());
  tap("Decrease bottom life");
  tap("Decrease bottom life");
  act(() => vi.advanceTimersByTime(1000));
  timing.mockClear();
  tap("Increase bottom life");
  expect(timing).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.objectContaining({
      toValue: 0,
      duration: 2000,
      easing: Easing.linear,
      useNativeDriver: true,
    }),
  );
  openHistory(1);
  act(() => vi.advanceTimersByTime(1500));
  tap("Close life history");
  expect(timing).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.objectContaining({ duration: 500 }),
  );
  expect(hasDelta("-1")).toBe(true);
  act(() => vi.advanceTimersByTime(500));
  expect(hasDelta("-1")).toBe(false);
});

test("each player's batch has its own timeout when taps overlap", () => {
  render();
  const tap = (label: string) => act(() => button(label).click());
  tap("Decrease bottom life");
  act(() => vi.advanceTimersByTime(500));
  tap("Increase top life");
  tap("Increase top life");
  act(() => vi.advanceTimersByTime(500));
  tap("Decrease bottom life");
  tap("Decrease bottom life");
  act(() => vi.advanceTimersByTime(1500));
  expect(hasDelta("+2")).toBe(false);
  expect(hasDelta("-3")).toBe(true);
  tap("Decrease top life");
  tap("Increase bottom life");
  expect(savedGame().changes).toMatchObject([
    { side: "bottom", delta: -2 },
    { side: "top", delta: 2 },
    { side: "top", delta: -1 },
  ]);
  expect(savedTotals()).toEqual({ top: 21, bottom: 18 });
});

test("canceling a change hides the row and supports crossing zero in the same batch", () => {
  render();
  const tap = (label: string) => act(() => button(label).click());
  tap("Increase top life");
  tap("Decrease top life");
  expect(hasDelta("+1")).toBe(false);
  openHistory(1);
  expect(document.body.textContent).toContain("Life changes will appear here");
  expect(ledger(savedGame())).toHaveLength(1);
  tap("Decrease top life");
  expect(savedGame().changes).toMatchObject([
    { side: "top", delta: -1, directions: [1, -1, -1] },
  ]);
  expect(document.body.textContent).not.toContain(
    "Life changes will appear here",
  );
  expect(hasDelta("-1")).toBe(true);
});

test.each([
  [1, "bottom", "top"],
  [2, "top", "bottom"],
] as const)(
  "Player %i can review changes while the other player keeps counting",
  (player, side, other) => {
    render();
    openHistory(player);
    expect(document.querySelector("nav")).toBeNull();
    expect(
      document.querySelector(`[aria-label="Decrease ${side} life"]`),
    ).toBeNull();
    act(() => button(`Decrease ${other} life`).click());
    const opponent = player === 1 ? 2 : 1;
    expect(
      document.querySelector(
        `[aria-label*="Player ${player} at 20, Player ${opponent} at 19"]`,
      ),
    ).toBeTruthy();
    expect(
      document.querySelector('[role="button"][aria-label^="Undo"]'),
    ).toBeNull();
    expect(savedTotals()).toMatchObject({ [side]: 20, [other]: 19 });
    openHistory(opponent);
    expect(
      document.querySelectorAll('[aria-label="Close life history"]'),
    ).toHaveLength(2);
    act(() => button("Close life history").click());
    expect(button("Player 2 settings")).toBeTruthy();
    expect(button("Close life history")).toBeTruthy();
    act(() => button("Close life history").click());
    expect(button("Player 1 settings")).toBeTruthy();
    expect(mocks.file.writeSync).toHaveBeenCalledOnce();
  },
);

test("reset from one half closes the other player's history", () => {
  render();
  openHistory(2);
  act(() => button("Player 1 settings").click());
  act(() => button("Reset").click());
  act(() => button("Reset both players").click());
  expect(document.body.textContent).not.toContain("Life history");
  expect(mocks.archives.size).toBe(0);
  expect(button("Player 1 settings")).toBeTruthy();
  expect(button("Player 2 settings")).toBeTruthy();
});

test("history shows the viewer first in the header, totals, changes and spoken labels", () => {
  render();
  const tap = (label: string) => act(() => button(label).click());
  tap("Decrease bottom life");
  tap("Increase top life");
  const rows = () =>
    Array.from(
      document.querySelectorAll('[aria-label*="Player 1 at"]'),
      (row) => row.getAttribute("aria-label"),
    );
  openHistory(1);
  expect(document.body.textContent).toContain("ElapsedPlayer 1Player 2");
  expect(rows()).toEqual([
    "Start, Player 1 at 20, Player 2 at 20",
    "00:00, Player 1 -1, Player 1 at 19, Player 2 at 20",
    "00:00, Player 2 +1, Player 1 at 19, Player 2 at 21",
  ]);
  expect(
    document.querySelector('[aria-label*="Player 2 +1"]')?.textContent,
  ).toBe("00:001921+1");
  tap("Close life history");
  openHistory(2);
  expect(document.body.textContent).toContain("ElapsedPlayer 2Player 1");
  expect(rows()).toEqual([
    "Start, Player 2 at 20, Player 1 at 20",
    "00:00, Player 1 -1, Player 2 at 20, Player 1 at 19",
    "00:00, Player 2 +1, Player 2 at 21, Player 1 at 19",
  ]);
  expect(
    document.querySelector('[aria-label*="Player 2 +1"]')?.textContent,
  ).toBe("00:0021+119");
});

test("opening history does not interrupt a pending correction", () => {
  render();
  const tap = (label: string) => act(() => button(label).click());
  tap("Decrease top life");
  openHistory(2);
  tap("Close life history");
  tap("Decrease top life");
  tap("Decrease top life");
  tap("Increase top life");
  expect(savedGame().changes).toMatchObject([
    { side: "top", delta: -2, directions: [-1, -1, -1, 1] },
  ]);
  expect(savedTotals()).toEqual({ top: 18, bottom: 20 });
});

test("previously saved reversals remain readable in the read-only log", () => {
  mocks.file.exists = true;
  mocks.file.textSync.mockReturnValue(
    JSON.stringify({
      current: {
        opening: { top: 20, bottom: 20 },
        startedAt: 0,
        changes: [
          { side: "top", delta: -2, taps: [1000, 1100] },
          { side: "top", delta: 2, taps: [2000], undo: true },
        ],
      },
      archives: [],
    }),
  );
  render();
  openHistory(2);
  expect(
    document.querySelector(
      '[aria-label="00:02, Undo, Player 2 +2, Player 2 at 20, Player 1 at 20"]',
    ),
  ).toBeTruthy();
  expect(
    document.querySelector('[role="button"][aria-label^="Undo"]'),
  ).toBeNull();
});

test("reset archives the ledger and either player can review it after a restart", () => {
  render();
  const tap = (label: string) => act(() => button(label).click());
  tap("Increase bottom life");
  tap("Player 1 settings");
  tap("Reset");
  tap("Reset both players");
  expect(mocks.archives.size).toBe(1);
  tap("Decrease top life");
  act(() => root.render(null));
  render();
  tap("Player 2 settings");
  tap("Life history");
  expect(document.querySelector("nav")).toBeNull();
  expect(document.body.textContent).toContain("Game 2 · Current");
  tap("Previous game");
  expect(document.body.textContent).toContain("Game 1 · Archived");
  expect(
    document.querySelector('[aria-label*="Player 2 at 20, Player 1 at 21"]'),
  ).toBeTruthy();
  tap("Back to current game");
  expect(
    document.querySelector('[aria-label*="Player 2 at 19, Player 1 at 20"]'),
  ).toBeTruthy();
  expect(savedTotals()).toEqual({ top: 19, bottom: 20 });
});

test("old local totals form the opening row without inventing earlier changes", () => {
  mocks.file.exists = true;
  mocks.file.textSync.mockReturnValue('{"top":-1,"bottom":30}');
  render();
  act(() => button("Increase top life").click());
  expect(savedGame().opening).toEqual({ top: -1, bottom: 30 });
  expect(savedGame().changes).toHaveLength(1);
  expect(savedTotals()).toEqual({ top: 0, bottom: 30 });
});

test("a failed archive write keeps the game readable and retries on the next tap", () => {
  const tap = (label: string) => act(() => button(label).click());
  render();
  tap("Decrease bottom life");
  tap("Player 1 settings");
  tap("Reset");
  const write = vi.spyOn(mocks.archives, "set").mockImplementationOnce(() => {
    throw new Error("Out of storage");
  });
  tap("Reset both players");
  write.mockRestore();
  expect(mocks.archives.size).toBe(0);
  expect(document.body.textContent).toContain("Couldn’t save");
  openHistory(1);
  tap("Previous game");
  expect(document.body.textContent).toContain("19");
  tap("Close life history");
  tap("Increase top life");
  leave();
  expect(mocks.archives.size).toBe(1);
  expect(document.body.textContent).not.toContain("Couldn’t save");
  expect(savedTotals()).toEqual({ top: 21, bottom: 20 });
  act(() => root.render(null));
  render();
  openHistory(1);
  tap("Previous game");
  expect(document.body.textContent).toContain("19");
});

test("a truncated write preserves the last good score and archive index across restart", () => {
  const tap = (label: string) => act(() => button(label).click());
  render();
  tap("Decrease bottom life");
  leave();
  tap("Player 1 settings");
  tap("Reset");
  tap("Reset both players");
  tap("Increase top life");
  leave();
  mocks.backup.writeSync.mockImplementationOnce(() => {
    mocks.backup.textSync.mockReturnValue('{"current":');
    throw new Error("interrupted");
  });
  tap("Increase top life");
  leave();
  expect(document.body.textContent).toContain("Couldn’t save");
  // A second attempt must retry the damaged slot, never the good one.
  mocks.backup.writeSync.mockImplementationOnce(() => {
    throw new Error("interrupted");
  });
  tap("Increase top life");
  leave();
  expect(mocks.file.writeSync).toHaveBeenCalledTimes(2);
  // Simulate process termination by remounting with the same files after a
  // write that's reported as successful but truncated on disk.
  tap("Increase top life");
  leave();
  mocks.backup.textSync.mockReturnValue('{"current":');
  act(() => root.render(null));
  render();
  openHistory(2);
  expect(document.body.textContent).toContain("Game 2 · Current");
  expect(
    document.querySelector('[aria-label*="Player 2 at 21, Player 1 at 20"]'),
  ).toBeTruthy();
  tap("Previous game");
  expect(
    document.querySelector('[aria-label*="Player 2 at 20, Player 1 at 19"]'),
  ).toBeTruthy();
});

test("reset archives an imported score even before the first new tap", () => {
  mocks.file.exists = true;
  mocks.file.textSync.mockReturnValue('{"top":17,"bottom":13}');
  render();
  const tap = (label: string) => act(() => button(label).click());
  tap("Player 1 settings");
  tap("Reset");
  tap("Reset both players");
  openHistory(1);
  tap("Previous game");
  expect(
    document.querySelector(
      '[aria-label="Start, Player 1 at 13, Player 2 at 17"]',
    ),
  ).toBeTruthy();
});

test("a silently truncated archive stays pending until the file is verified", () => {
  const tap = (label: string) => act(() => button(label).click());
  render();
  tap("Decrease bottom life");
  tap("Player 1 settings");
  tap("Reset");
  const write = vi
    .spyOn(mocks.archives, "set")
    .mockImplementationOnce((name) =>
      Map.prototype.set.call(mocks.archives, name, '{"opening":'),
    );
  tap("Reset both players");
  write.mockRestore();
  expect(document.body.textContent).toContain("Couldn’t save");
  expect(mocks.backup.writeSync).not.toHaveBeenCalled();
  openHistory(1);
  tap("Previous game");
  expect(
    document.querySelector('[aria-label*="Player 1 at 19, Player 2 at 20"]'),
  ).toBeTruthy();
  tap("Close life history");
  tap("Increase top life");
  leave();
  expect(document.body.textContent).not.toContain("Couldn’t save");
  act(() => root.render(null));
  render();
  openHistory(1);
  tap("Previous game");
  expect(
    document.querySelector('[aria-label*="Player 1 at 19, Player 2 at 20"]'),
  ).toBeTruthy();
});

test("a cold offline launch keeps life totals available without a roster, timer or private settings", () => {
  mocks.network.mockReturnValue({
    live: false,
    status: "offline",
    scope: null,
  });
  mocks.viewer.mockReturnValue("ready");
  mocks.user.mockReturnValue({ id: "player", fullName: "Private Player" });
  act(() => root.render(<HomeScreen />));
  expect(document.body.textContent).toContain("Reconnecting automatically");
  expect(document.body.textContent).not.toContain("No active tournaments");
  act(() => root.render(<SettingsScreen />));
  expect(document.body.textContent).not.toContain("Private Player");
  act(() => root.render(<NotificationsScreen />));
  expect(document.body.textContent).toContain("Offline");
  render();
  expect(button("Player 1 settings")).toBeTruthy();
  expect(mocks.tournaments).not.toHaveBeenCalled();
  expect(mocks.current).not.toHaveBeenCalled();
});

test("Home loads its list while the session is checked and shows it only once live", () => {
  const home = (network: object) => {
    mocks.network.mockReturnValue({ live: false, scope: null, ...network });
    act(() => root.render(<HomeScreen />));
    return document.body.textContent;
  };
  mocks.viewer.mockReturnValue("ready");
  mocks.tournaments.mockReturnValue({
    status: "CanLoadMore",
    results: [],
    loadMore: vi.fn(),
  });
  home({ status: "checking", session: null });
  home({ status: "unverified", session: "a" });
  expect(mocks.tournaments).not.toHaveBeenCalled();
  const checking = home({ status: "checking", session: "a" });
  expect(mocks.tournaments).toHaveBeenCalled();
  expect(checking).toContain("Checking connection");
  expect(checking).not.toMatch(/tournaments found|Your tournaments/);
  const live = home({ status: "live", live: true, scope: "a", session: "a" });
  expect(live).toMatch(/Your tournaments.*No active tournaments found so far/);
  expect(live).not.toContain("Checking connection");
  mocks.tournaments.mockClear();
  expect(home({ status: "offline", scope: "a", session: "a" })).toContain(
    "Offline",
  );
  expect(mocks.tournaments).not.toHaveBeenCalled();
});

test("Home reads its list again when a check ends after a failed read", () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const home = (network: object) => {
      mocks.network.mockReturnValue({ scope: "a", session: "a", ...network });
      act(() => root.render(<HomeScreen />));
      return document.body.textContent;
    };
    const failed = () => {
      throw new Error("private list diagnostic");
    };
    const empty = () => ({ status: "Exhausted", results: [] });
    mocks.viewer.mockReturnValue("ready");
    mocks.tournaments.mockImplementation(failed);
    expect(home({ live: false, status: "checking" })).not.toContain("load");
    mocks.tournaments.mockImplementation(empty);
    expect(home({ live: true, status: "live" })).toContain("No active");

    mocks.tournaments.mockImplementation(failed);
    expect(home({ live: true, status: "live" })).toContain("Couldn’t load");
    home({ live: false, status: "checking" });
    expect(home({ live: true, status: "live" })).toContain("Couldn’t load");
    home({ live: false, status: "checking" });
    mocks.tournaments.mockImplementation(empty);
    expect(home({ live: true, status: "live" })).toContain("No active");
  } finally {
    quiet.mockRestore();
  }
});

test("Home keeps scanning available after a failed list read and waits for exhaustion before declaring it empty", () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    mocks.viewer.mockReturnValue("ready");
    mocks.tournaments.mockImplementation(() => {
      throw new Error("private list diagnostic");
    });
    const home = () => act(() => root.render(<HomeScreen />));
    home();
    expect(document.body.textContent).toContain(
      "Couldn’t load your tournaments",
    );
    expect(document.body.textContent).not.toMatch(
      /private list diagnostic|No active tournaments/,
    );
    act(() => button("Scan a QR code").click());
    expect(mocks.navigate).toHaveBeenCalledWith("/scan");
    const loadMore = vi.fn();
    mocks.tournaments.mockReturnValue({
      status: "LoadingFirstPage",
      results: [],
      loadMore,
    });
    act(() => button("Retry").click());
    expect(document.body.textContent).not.toContain("No active tournaments");
    mocks.tournaments.mockReturnValue({
      status: "CanLoadMore",
      results: [],
      loadMore,
    });
    home();
    expect(document.body.textContent).toContain("Load more to keep looking");
    act(() => button("Load more tournaments").click());
    expect(loadMore).toHaveBeenCalledOnce();
    mocks.tournaments.mockReturnValue({
      status: "LoadingMore",
      results: [],
      loadMore,
    });
    home();
    expect(document.body.textContent).not.toContain("No active tournaments");
    mocks.tournaments.mockReturnValue({
      status: "Exhausted",
      results: [],
      loadMore,
    });
    home();
    expect(document.body.textContent).toContain("No active tournaments");
    expect(button("Scan a QR code to join")).toBeTruthy();
    mocks.tournaments.mockReturnValue({
      status: "Exhausted",
      results: [
        {
          tournament: {
            _id: "fixture",
            name: "Local Cup",
            publicCode: "ABC123",
            startDate: 0,
            timeZone: "UTC",
            lifecycle: "upcoming",
            registration: "open",
          },
        },
      ],
    });
    home();
    const card = [
      ...document.querySelectorAll<HTMLElement>('[role="button"]'),
    ].find((el) => el.textContent?.includes("Local Cup"));
    expect(card).toBeDefined();
    act(() => card!.click());
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith({
      pathname: "/tournaments/[code]",
      params: { code: "ABC123" },
    });
  } finally {
    quiet.mockRestore();
  }
});

test("moving between tournament screens leaves the hidden tracker alone", () => {
  render();
  visit("/");
  const menu = mocks.menu;
  visit("/tournaments/ABC123");
  visit("/notice");
  expect(mocks.menu).toBe(menu);
});
