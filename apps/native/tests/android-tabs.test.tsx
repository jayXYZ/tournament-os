import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { PlayerTabs } from "@/components/player-tabs.android";

const trackerListeners = { tabPress: vi.fn() };
const navigation = vi.hoisted(() => ({
  emit: vi.fn(),
  navigateToTab: vi.fn(),
  selected: 0,
  eventOpen: false,
  reduced: false,
  slides: [] as {
    toValue: number;
    done: (result: { finished: boolean }) => void;
  }[],
  springs: [] as number[],
}));
vi.mock("expo-router", () => ({
  usePathname: () => (navigation.eventOpen ? "/tournaments/demo" : "/"),
}));
vi.mock("expo-router/js-tabs", () => ({
  Tabs: Object.assign(
    ({
      children,
      tabBar,
    }: {
      children: ReactElement<{ name: string }>[];
      tabBar: (props: object) => ReactElement | null;
    }) =>
      tabBar({
        state: {
          index: navigation.selected,
          routes: children.map(({ props: { name } }) => ({
            name,
            key: name + "-key",
          })),
        },
        insets: { top: 24, bottom: 48, left: 0, right: 0 },
        emitter: { emit: navigation.emit },
        navigateToTab: navigation.navigateToTab,
      }),
    { Screen: () => null },
  ),
}));
vi.mock("expo-blur", () => ({
  BlurTargetView: () => null,
  BlurView: () => null,
}));
vi.mock("expo-symbols", () => ({
  SymbolView: ({ name }: { name: { android: string } }) => (
    <span data-icon={name.android} />
  ),
}));
// react-native-web finishes animations at once. Hold each one until the test
// ends it.
vi.mock("react-native", async (original) => {
  const native = await original<typeof import("react-native")>();
  return {
    ...native,
    AccessibilityInfo: {
      isReduceMotionEnabled: async () => navigation.reduced,
      addEventListener: () => ({ remove: () => {} }),
    },
    Animated: {
      ...native.Animated,
      timing: (_: unknown, { toValue }: { toValue: number }) => ({
        start: (done: (result: { finished: boolean }) => void) =>
          navigation.slides.push({ toValue, done }),
        stop: () => {},
      }),
      spring: (_: unknown, { toValue }: { toValue: number }) => ({
        start: () => navigation.springs.push(toValue),
        stop: () => {},
      }),
    },
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ bottom: 48 }),
}));

let root: Root;
const show = (hidden: boolean) =>
  act(async () =>
    root.render(
      <PlayerTabs hidden={hidden} trackerListeners={trackerListeners} />,
    ),
  );
const bar = () => document.querySelector('[role="tablist"]');
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  navigation.selected = 0;
  navigation.eventOpen = false;
  navigation.reduced = false;
  navigation.slides = [];
  navigation.springs = [];
  navigation.emit.mockReturnValue({ defaultPrevented: false });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await show(false);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

test("the Android bar exposes the selected tab and hides for full-screen routes", () => {
  expect(
    Array.from(document.querySelectorAll('[role="tab"]'), (el) => [
      el.getAttribute("aria-label"),
      el.getAttribute("aria-selected"),
    ]),
  ).toEqual([
    ["Tournament", "true"],
    ["Life tracker", "false"],
    ["Settings", "false"],
  ]);
  expect(document.querySelector('[role="tablist"]')?.textContent).toBe("");
  expect(
    document.querySelector('[aria-label="Tournament"] [data-icon="swords"]'),
  ).toBeTruthy();
  act(() =>
    root.render(<PlayerTabs hidden trackerListeners={trackerListeners} />),
  );
  expect(document.querySelector('[role="tablist"]')).toBeNull();
});

test("the bar slides out only over the tracker and stays until it has left", async () => {
  expect(navigation.slides).toEqual([]);
  navigation.selected = 1;
  await show(false);
  await show(true);
  expect(navigation.slides.at(-1)!.toValue).toBe(0);
  expect(bar()!.closest('[aria-hidden="true"]')).toBeTruthy();
  // Shown again before it left.
  await show(false);
  const [exit, entrance] = navigation.slides.slice(-2);
  expect(entrance.toValue).toBe(1);
  act(() => exit.done({ finished: false }));
  expect(bar()!.closest('[aria-hidden="true"]')).toBeNull();
  await show(true);
  // The first exit had finished natively, but reports it only now.
  act(() => exit.done({ finished: true }));
  expect(bar()).toBeTruthy();
  act(() => navigation.slides.at(-1)!.done({ finished: true }));
  expect(bar()).toBeNull();
});

test("the highlight moves to the selected tab and jumps with reduced motion", async () => {
  navigation.selected = 1;
  await show(false);
  // The initial position, then the move.
  expect(navigation.springs).toHaveLength(2);
  act(() => root.unmount());
  navigation.reduced = true;
  navigation.springs = [];
  navigation.slides = [];
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await show(false);
  navigation.selected = 2;
  await show(false);
  await show(true);
  expect(bar()).toBeNull();
  expect(navigation.springs).toEqual([]);
  expect(navigation.slides).toEqual([]);
});

test("Tournament resumes the existing stack and reselecting it leaves the event open", () => {
  navigation.eventOpen = true;
  navigation.selected = 2;
  const render = () =>
    act(() =>
      root.render(
        <PlayerTabs hidden={false} trackerListeners={trackerListeners} />,
      ),
    );
  render();
  const tournament = document.querySelector<HTMLElement>(
    '[aria-label="Tournament"]',
  )!;
  act(() => tournament.click());
  expect(navigation.navigateToTab).toHaveBeenCalledWith("(home)-key");
  navigation.selected = 0;
  render();
  navigation.emit.mockClear();
  act(() => tournament.click());
  expect(navigation.emit).not.toHaveBeenCalled();
  expect(navigation.navigateToTab).toHaveBeenCalledOnce();
});

test("tab presses respect cancellation and allow reselection on the tournament list", () => {
  const [tournament, tracker, settings] =
    document.querySelectorAll<HTMLElement>('[role="tab"]');
  act(() => tournament.click());
  expect(navigation.emit).toHaveBeenCalledWith({
    type: "tabPress",
    target: "(home)-key",
    canPreventDefault: true,
  });
  navigation.emit.mockReturnValueOnce({ defaultPrevented: true });
  act(() => tracker.click());
  expect(navigation.navigateToTab).not.toHaveBeenCalled();
  act(() => settings.click());
  expect(navigation.navigateToTab).toHaveBeenCalledWith("(settings)-key");
});
