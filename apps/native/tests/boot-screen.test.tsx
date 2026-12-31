import { act } from "react";
import { Platform } from "react-native";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { BootScreen } from "@/components/boot-screen";
import { ConnectionStatus } from "@/components/connection-status";
import { BootingProvider, useBoot } from "@/lib/booting";

const mocks = vi.hoisted(() => ({
  status: "connecting",
  path: "/",
  navigate: vi.fn(),
  hideSplash: vi.fn(),
  done: vi.fn(),
  back: vi.fn(),
  removeBack: vi.fn(),
  exit: vi.fn(),
  announce: vi.fn(),
}));
vi.mock("@/lib/player-connection", () => ({
  usePlayerConnection: () => ({ status: mocks.status, retry: vi.fn() }),
}));
vi.mock("expo-router", () => ({
  usePathname: () => mocks.path,
  useRouter: () => ({ navigate: mocks.navigate }),
  useIsFocused: () => true,
}));
vi.mock("@/components/unverified-viewer-actions", () => ({
  UnverifiedViewerActions: () => null,
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 44, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("react-native", async (original) => {
  const native = await original<typeof import("react-native")>();
  return {
    ...native,
    BackHandler: { addEventListener: mocks.back, exitApp: mocks.exit },
    AccessibilityInfo: {
      ...native.AccessibilityInfo,
      announceForAccessibility: mocks.announce,
    },
  };
});
vi.mock("expo-splash-screen", () => ({ hide: mocks.hideSplash }));
vi.mock("expo-image", () => ({
  Image: ({ onLoadEnd }: { onLoadEnd?: () => void }) => (
    <button data-testid="mark" onClick={onLoadEnd} />
  ),
}));

let root: Root;
const render = () => act(() => root.render(<BootScreen onDone={mocks.done} />));
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
function onPlatform(os: "ios" | "android", run: () => void) {
  const original = Platform.OS;
  Object.assign(Platform, { OS: os });
  try {
    run();
  } finally {
    Object.assign(Platform, { OS: original });
  }
}
const mark = () => document.querySelector<HTMLElement>("[data-testid=mark]");

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  mocks.back.mockReturnValue({ remove: mocks.removeBack });
  mocks.status = "connecting";
  mocks.path = "/";
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("holds the native splash until the mark has loaded", () => {
  render();
  expect(mocks.hideSplash).not.toHaveBeenCalled();
  act(() => mark()!.click());
  expect(mocks.hideSplash).toHaveBeenCalledOnce();
  expect(mocks.done).not.toHaveBeenCalled();
});

test.each(["live", "unverified", "failed"])(
  "stays through checking and a dropped socket, leaves on %s and never returns",
  (settled) => {
    render();
    mocks.status = "checking";
    render();
    mocks.status = "offline";
    render();
    expect(mark()).toBeTruthy();
    expect(mocks.done).not.toHaveBeenCalled();
    mocks.status = settled;
    render();
    expect(mocks.done).toHaveBeenCalledOnce();
    expect(mocks.hideSplash).toHaveBeenCalled();
    wait(1000);
    expect(mark()).toBeNull();
    mocks.status = "checking";
    render();
    wait(10_000);
    expect(mark()).toBeNull();
    expect(mocks.done).toHaveBeenCalledOnce();
  },
);

test("a slow connection gives way to the connection status", () => {
  render();
  wait(7999);
  expect(mocks.done).not.toHaveBeenCalled();
  wait(1);
  expect(mocks.done).toHaveBeenCalledOnce();
  wait(1000);
  expect(mark()).toBeNull();
});

test("a slow connection offers Life Tracker, which dismisses the screen", () => {
  render();
  expect(document.body.textContent).toBe("");
  wait(3000);
  const open = [
    ...document.querySelectorAll<HTMLElement>("[role=button]"),
  ].find((button) => button.textContent === "Open Life Tracker")!;
  act(() => open.click());
  expect(mocks.navigate).toHaveBeenCalledWith("/life-tracker");
  expect(mocks.done).not.toHaveBeenCalled();
  mocks.path = "/life-tracker";
  render();
  expect(mocks.done).toHaveBeenCalledOnce();
  wait(1000);
  expect(mark()).toBeNull();
});

test("a link to Life Tracker never shows the screen", () => {
  mocks.path = "/life-tracker";
  render();
  expect(mark()).toBeNull();
  expect(mocks.done).toHaveBeenCalledOnce();
  expect(mocks.hideSplash).toHaveBeenCalled();
});

test("Android's Back leaves the app instead of moving the hidden screens", () =>
  onPlatform("android", () => {
    render();
    // The navigator adds its listener in the same commit. Ours must be later.
    expect(mocks.back).not.toHaveBeenCalled();
    wait(0);
    expect(mocks.back.mock.lastCall![1]()).toBe(true);
    expect(mocks.exit).toHaveBeenCalledOnce();
    mocks.status = "live";
    render();
    expect(mocks.removeBack).toHaveBeenCalledOnce();
  }));

test.each(["ios", "android"] as const)(
  "%s announces the connection status only once it is uncovered",
  (os) =>
    onPlatform(os, () => {
      mocks.status = "offline";
      const show = (booting: boolean) =>
        act(() =>
          root.render(
            <BootingProvider value={booting}>
              <ConnectionStatus />
            </BootingProvider>,
          ),
        );
      show(true);
      expect(mocks.announce).not.toHaveBeenCalled();
      show(false);
      expect(mocks.announce).toHaveBeenCalledOnce();
      // Later changes are the live region's job on Android.
      mocks.status = "failed";
      show(false);
      expect(mocks.announce).toHaveBeenCalledTimes(os === "ios" ? 2 : 1);
    }),
);

test("a remounted root layout does not boot again", () => {
  function Layout() {
    const boot = useBoot();
    return (
      <>
        {String(boot.booting)}
        {boot.needed && <BootScreen onDone={boot.finish} />}
      </>
    );
  }
  const show = (layout: boolean) =>
    act(() => root.render(layout ? <Layout /> : null));
  show(true);
  expect(mark()).toBeTruthy();
  expect(document.body.textContent).toBe("true");
  mocks.status = "live";
  show(true);
  expect(document.body.textContent).toBe("false");
  show(false);
  mocks.status = "connecting";
  show(true);
  expect(mark()).toBeNull();
  expect(document.body.textContent).toBe("false");
});
