// @vitest-environment jsdom

import { reviewAfter } from "@paper-pairings/shared/decklist-coverage";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { useDeckClock } from "./hooks";
import { createClock } from "./clock";

const query = vi.hoisted(() => vi.fn());
vi.mock("convex/react", () => ({ useQuery: query }));

const MINUTE = 60_000;
const minute = Math.floor(1_700_000_000_000 / MINUTE) * MINUTE;
const released = minute + 27_000;
const expires = released + reviewAfter;
const lastMinute = expires - 27_000;

let wake: Set<() => void>;
const clock = createClock({
  isVisible: () => true,
  subscribe: (onChange) => {
    wake.add(onChange);
    return () => wake.delete(onChange);
  },
});
let latest: number;
let renders: number;
function Probe({ at, enabled }: { at: number; enabled?: boolean }) {
  renders += 1;
  latest = useDeckClock(clock, at, { enabled });
  return null;
}
let root: Root;
const render = (at: number, enabled?: boolean) =>
  act(() => root.render(createElement(Probe, { at, enabled })));
const advance = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  query.mockReset().mockReturnValue({ updatedAt: released });
  wake = new Set();
  renders = 0;
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  expect(vi.getTimerCount()).toBe(0);
  expect(wake.size).toBe(0);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("a release already behind the real time applies on its first render", () => {
  vi.setSystemTime(released + 1000);
  query.mockReturnValue(undefined);
  render(minute);
  expect(latest).toBe(minute);
  query.mockReturnValue({ updatedAt: released });
  renders = 0;
  render(minute);
  expect(latest).toBe(released);
  expect(renders).toBe(1);
  expect(vi.getTimerCount()).toBe(0);
});

test("a release ahead of this browser waits for its own clock", () => {
  vi.setSystemTime(released - 1000);
  render(minute);
  advance(999);
  expect(latest).toBe(minute);
  advance(2);
  expect(latest).toBe(released);
});

test("the clock changes once at nine days and then follows the minute", () => {
  vi.setSystemTime(expires - 1000);
  render(lastMinute);
  renders = 0;
  advance(999);
  expect(latest).toBe(lastMinute);
  expect(renders).toBe(0);
  advance(2);
  expect(latest).toBe(expires);
  expect(renders).toBe(1);
  expect(vi.getTimerCount()).toBe(0);
  advance(33_000);
  render(lastMinute + MINUTE);
  expect(latest).toBe(lastMinute + MINUTE);
});

test("a timer left early by a clock correction waits out the remainder", () => {
  vi.setSystemTime(expires - 1000);
  render(lastMinute);
  vi.setSystemTime(expires - 1500);
  advance(1001);
  expect(Date.now()).toBeLessThan(expires);
  expect(latest).toBe(lastMinute);
  advance(499);
  expect(latest).toBe(lastMinute);
  advance(2);
  expect(latest).toBe(expires);
  expect(vi.getTimerCount()).toBe(0);
});

test("re-rendering keeps the timer and wake listener in place", () => {
  vi.setSystemTime(expires - 1000);
  const subscribe = vi.spyOn(clock, "subscribe");
  render(lastMinute);
  render(lastMinute);
  render(lastMinute);
  expect(subscribe).toHaveBeenCalledTimes(1);
  subscribe.mockRestore();
});

test("a clock stepped back after the boundary crosses it again on time", () => {
  vi.setSystemTime(expires + 200);
  render(lastMinute);
  expect(latest).toBe(expires);
  vi.setSystemTime(expires - 300);
  render(lastMinute);
  expect(latest).toBe(lastMinute);
  advance(301);
  expect(latest).toBe(expires);
});

test("a wake notices a clock stepped back after the boundary", () => {
  vi.setSystemTime(expires + 200);
  render(lastMinute);
  expect(latest).toBe(expires);
  vi.setSystemTime(expires - 300);
  act(() => wake.forEach((refresh) => refresh()));
  expect(latest).toBe(lastMinute);
  advance(301);
  expect(latest).toBe(expires);
});

test("a wake inside the boundary minute rereads the time", () => {
  vi.setSystemTime(expires - 1000);
  render(lastMinute);
  // A suspended page keeps its timer pending while the wall clock moves on.
  vi.setSystemTime(expires + 5000);
  expect(latest).toBe(lastMinute);
  act(() => wake.forEach((refresh) => refresh()));
  expect(latest).toBe(expires);
});

test("minutes without a boundary hold no timer or wake listener", () => {
  vi.setSystemTime(expires - 2 * MINUTE);
  render(lastMinute - MINUTE);
  expect(latest).toBe(lastMinute - MINUTE);
  expect(vi.getTimerCount()).toBe(0);
  expect(wake.size).toBe(0);
});

test("a disabled clock skips the release and server rendering uses the minute", () => {
  vi.setSystemTime(released + 1000);
  query.mockImplementation((_, args) =>
    args === "skip" ? undefined : { updatedAt: released },
  );
  render(minute, false);
  expect(query).toHaveBeenLastCalledWith(expect.anything(), "skip");
  expect(latest).toBe(minute);
  renderToString(createElement(Probe, { at: minute }));
  expect(latest).toBe(minute);
});
