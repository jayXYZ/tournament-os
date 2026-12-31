import { act, type ComponentProps, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { PlayerTabs } from "@/components/player-tabs.android";

const trackerListeners = { tabPress: vi.fn() };
const navigation = vi.hoisted(() => ({
  emit: vi.fn(),
  navigateToTab: vi.fn(),
  selected: 0,
  eventOpen: false,
  exits: [] as unknown[],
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
vi.mock("react-native-reanimated", async () => {
  const { View } = await import("react-native");
  return {
    default: {
      View: ({
        exiting,
        ...props
      }: ComponentProps<typeof View> & { exiting?: unknown }) => {
        if (exiting) navigation.exits.push(exiting);
        return <View {...props} />;
      },
    },
    FadeInDown: { duration: () => undefined },
    FadeOutDown: { duration: (ms: number) => `down ${ms}` },
    useAnimatedStyle: () => ({}),
    withSpring: (value: number) => value,
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ bottom: 48 }),
}));

let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  navigation.selected = 0;
  navigation.eventOpen = false;
  navigation.exits = [];
  navigation.emit.mockReturnValue({ defaultPrevented: false });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  act(() =>
    root.render(
      <PlayerTabs hidden={false} trackerListeners={trackerListeners} />,
    ),
  );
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

test("the bar animates away only from the tracker", () => {
  expect(navigation.exits).toEqual([]);
  navigation.selected = 1;
  act(() =>
    root.render(
      <PlayerTabs hidden={false} trackerListeners={trackerListeners} />,
    ),
  );
  expect(navigation.exits).toEqual(["down 240"]);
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
