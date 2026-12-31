import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { BootScreen } from "@/components/boot-screen";

const mocks = vi.hoisted(() => ({
  status: "connecting",
  path: "/",
  navigate: vi.fn(),
  hideSplash: vi.fn(),
  done: vi.fn(),
}));
vi.mock("@/lib/player-connection", () => ({
  usePlayerConnection: () => ({ status: mocks.status }),
}));
vi.mock("expo-router", () => ({
  usePathname: () => mocks.path,
  useRouter: () => ({ navigate: mocks.navigate }),
}));
vi.mock("expo-splash-screen", () => ({ hide: mocks.hideSplash }));
vi.mock("expo-image", () => ({
  Image: ({ onLoadEnd }: { onLoadEnd?: () => void }) => (
    <button data-testid="mark" onClick={onLoadEnd} />
  ),
}));

let root: Root;
const render = () => act(() => root.render(<BootScreen onDone={mocks.done} />));
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const mark = () => document.querySelector<HTMLElement>("[data-testid=mark]");

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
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

test.each(["live", "offline", "unverified", "failed"])(
  "stays through connecting and checking, leaves on %s and never returns",
  (settled) => {
    render();
    mocks.status = "checking";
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

test("a slow connection offers Life Tracker, then gives way to the connection status", () => {
  render();
  expect(document.body.textContent).toBe("");
  wait(3000);
  const open = [
    ...document.querySelectorAll<HTMLElement>("[role=button]"),
  ].find((button) => button.textContent === "Open Life Tracker")!;
  act(() => open.click());
  expect(mocks.navigate).toHaveBeenCalledWith("/life-tracker");
  expect(mocks.done).not.toHaveBeenCalled();
  wait(5000);
  expect(mocks.done).toHaveBeenCalledOnce();
  wait(1000);
  expect(mark()).toBeNull();
});

test("Life Tracker never waits for a connection", () => {
  mocks.path = "/life-tracker";
  render();
  expect(mocks.done).toHaveBeenCalledOnce();
  expect(mocks.hideSplash).toHaveBeenCalled();
});
