import { act } from "react";
import { Animated, Platform } from "react-native";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { BootScreen } from "@/components/boot-screen";
import { ConnectionStatus } from "@/components/connection-status";
import { Arriving, BrandLockup } from "@/components/brand-lockup";
import {
  ArrivalProvider,
  BootingProvider,
  createArrival,
  useBoot,
  type Arrival,
} from "@/lib/booting";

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
  reduceMotion: false as boolean | undefined,
}));
vi.mock("@/lib/reduced-motion", () => ({
  useReducedMotion: () => mocks.reduceMotion,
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
let arrival: Arrival;
const render = () =>
  act(() => root.render(<BootScreen arrival={arrival} onDone={mocks.done} />));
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
  mocks.reduceMotion = false;
  arrival = createArrival(0);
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
        {boot.needed && (
          <BootScreen arrival={boot.arrival} onDone={boot.finish} />
        )}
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

describe("leaving for the signed-out home screen", () => {
  const show = () =>
    act(() =>
      root.render(
        <>
          <ArrivalProvider value={arrival}>
            {mocks.status === "live" && (
              <>
                <BrandLockup />
                <Arriving from={0.8} to={1} y={16}>
                  <p>Sign in</p>
                </Arriving>
              </>
            )}
          </ArrivalProvider>
          <BootScreen arrival={arrival} onDone={mocks.done} />
        </>,
      ),
    );
  const marks = () => [
    ...document.querySelectorAll<HTMLElement>("[data-testid=mark]"),
  ];
  const opacity = (node: HTMLElement) =>
    Number(node.parentElement!.style.opacity);
  const button = () =>
    [...document.querySelectorAll("p")].find(
      (node) => node.textContent === "Sign in",
    )!;

  // Under test react-native-web finishes animations at once. Step through
  // this one by hand.
  const at = (progress: number) =>
    act(() => arrival.progress.setValue(progress));
  let end: (finished: boolean) => void;
  const stop = vi.fn();
  beforeEach(() => {
    vi.spyOn(Animated, "timing").mockImplementation((value, { toValue }) => {
      return {
        start: (done: (result: { finished: boolean }) => void) => {
          end = (finished) =>
            act(() => {
              if (finished)
                (value as Animated.Value).setValue(toValue as number);
              done({ finished });
            });
        },
        stop,
        reset: () => {},
      } as Animated.CompositeAnimation;
    });
    // The boot mark is the last one: 120 points centred at (200, 400). The
    // lockup's is 72 points centred at (100, 350).
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function (this: Element) {
        const boot = this.contains(marks().at(-1)!);
        return boot
          ? new DOMRect(140, 340, 120, 120)
          : new DOMRect(64, 314, 72, 72);
      },
    );
  });
  afterEach(() => vi.restoreAllMocks());

  // Boots, then connects. Measuring takes a tick on the web.
  const leave = () => {
    show();
    mocks.status = "live";
    show();
    wait(10);
    expect(marks()).toHaveLength(2);
  };
  const expectHome = () => {
    expect(marks()).toHaveLength(1);
    expect(opacity(marks()[0])).toBe(1);
    expect(opacity(button())).toBe(1);
  };

  test("the mark flies onto the lockup before the button eases in", () => {
    leave();
    at(0.7);
    expect(opacity(marks()[0])).toBe(0);
    expect(opacity(button())).toBe(0);
    at(0.9);
    expect(opacity(button())).toBeCloseTo(0.5);
    at(0.99);
    expect(opacity(marks()[0])).toBe(0);
    const flying = marks()[1].parentElement!.style.transform;
    const [x, y, scale] = flying.match(/-?[\d.]+/g)!.map(Number);
    expect(x).toBeCloseTo(-99);
    expect(y).toBeCloseTo(-49.5);
    expect(scale).toBeCloseTo(0.604);
    end(true);
    expectHome();
  });

  test.each([
    ["reduced motion", () => (mocks.reduceMotion = true)],
    ["an unread motion setting", () => (mocks.reduceMotion = undefined)],
    ["a linked screen in front", () => (mocks.path = "/join/ABCD")],
  ])("%s fades out over a finished screen instead", (_, given) => {
    given();
    leave();
    expect(marks()[1].parentElement!.style.transform).toBe("");
    expect(opacity(marks()[0])).toBe(1);
    expect(opacity(button())).toBe(1);
    end(true);
    expectHome();
  });

  test("an animation cut short still leaves the screen visible", () => {
    leave();
    at(0.5);
    end(false);
    expectHome();
  });

  test.each([
    ["a link", "before", () => (mocks.path = "/join/ABCD")],
    ["a link", "after", () => (mocks.path = "/join/ABCD")],
    ["a dropped connection", "before", () => (mocks.status = "offline")],
    ["a dropped connection", "after", () => (mocks.status = "offline")],
  ])(
    "%s hides the flight without stopping it, and home returns %s it ends",
    (_, when, interrupt) => {
      leave();
      at(0.5);
      interrupt();
      show();
      const screen = marks().at(-1)!.parentElement!.parentElement!;
      expect(screen.style.opacity).toBe("0");
      expect(stop).not.toHaveBeenCalled();
      if (when === "after") end(true);
      mocks.path = "/";
      mocks.status = "live";
      show();
      if (when === "before") {
        expect(screen.style.opacity).toBe("1");
        end(true);
      }
      expectHome();
    },
  );

  test("a mark that can't be measured fades instead", () => {
    vi.mocked(Element.prototype.getBoundingClientRect).mockReturnValue(
      new DOMRect(0, 0, 0, 0),
    );
    leave();
    expect(marks()[1].parentElement!.style.transform).toBe("");
    expect(opacity(button())).toBe(1);
    end(true);
    expectHome();
  });
});
