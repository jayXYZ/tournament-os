import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import HomeScreen from "@/app/index";
import LifeTrackerScreen from "@/app/life-tracker";
import NotificationsScreen from "@/app/notifications";

const mocks = vi.hoisted(() => ({
  file: { exists: false, create: vi.fn(), textSync: vi.fn(), write: vi.fn() },
  params: vi.fn(),
  navigate: vi.fn(),
  dismissTo: vi.fn(),
  viewer: vi.fn(),
  alert: vi.fn(),
  tournaments: vi.fn(),
  access: vi.fn(),
  current: vi.fn(),
}));
vi.mock("expo-file-system", () => ({
  Paths: { document: "documents" },
  File: class {
    constructor() {
      return mocks.file;
    }
  },
}));
vi.mock("expo-router", () => ({
  useIsFocused: () => true,
  useLocalSearchParams: mocks.params,
  useRouter: () => ({ navigate: mocks.navigate, dismissTo: mocks.dismissTo }),
}));
vi.mock("@clerk/expo", () => ({ useAuth: () => ({ userId: null }) }));
vi.mock("@/lib/notification-device", () => ({}));
vi.mock("@clerk/expo/native", () => ({ UserButton: () => null }));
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
vi.mock("react-native", async (original) => ({
  ...(await original<typeof import("react-native")>()),
  Alert: { alert: mocks.alert },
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
  mocks.tournaments.mockReturnValue({ results: [] });
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test.each(["pending", "signedOut", "unverified", "ready"])(
  "Home opens both tools without an event when auth is %s",
  (state) => {
    mocks.viewer.mockReturnValue(state);
    act(() => root.render(<HomeScreen />));
    act(() => button("Life tracker").click());
    expect(mocks.navigate).toHaveBeenCalledWith("/life-tracker");
    act(() => button("Notifications").click());
    expect(mocks.navigate).toHaveBeenLastCalledWith("/notifications");
  },
);

test("Notifications keeps the tournament for the tracker and Home returns to the list", () => {
  mocks.viewer.mockReturnValue("signedOut");
  mocks.params.mockReturnValue({ code: "ABC123" });
  act(() => root.render(<NotificationsScreen />));
  expect(document.body.textContent).toContain(
    "Sign in to manage notifications.",
  );
  act(() => button("Notifications").click());
  expect(mocks.navigate).not.toHaveBeenCalled();
  act(() => button("Life tracker").click());
  expect(mocks.navigate).toHaveBeenCalledWith({
    pathname: "/life-tracker",
    params: { code: "ABC123" },
  });
  act(() => button("Home").click());
  expect(mocks.dismissTo).toHaveBeenCalledWith("/");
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
  expect(document.body.textContent).toContain("-2");
  expect(document.body.textContent).toContain("+1");
  act(() => {
    vi.advanceTimersByTime(2000);
  });
  expect(document.body.textContent).not.toContain("-2");
  expect(document.body.textContent).not.toContain("+1");
  act(() => root.render(null));
  render();
  expect(document.body.textContent).toContain("18");
  expect(document.body.textContent).toContain("21");
  act(() => button("Reset").click());
  expect(JSON.parse(mocks.file.textSync())).toEqual({ top: 18, bottom: 21 });
  act(() => mocks.alert.mock.calls[0][2][1].onPress());
  expect(JSON.parse(mocks.file.textSync())).toEqual({ top: 20, bottom: 20 });
  expect(document.body.textContent).not.toContain("+2");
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
