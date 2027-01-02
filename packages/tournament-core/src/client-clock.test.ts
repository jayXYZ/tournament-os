// @vitest-environment jsdom

import { act, createElement } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { roundedClock, useClientClock, useHasPassed } from "./client-clock.ts";
import type { ClientClockOptions } from "./client-clock.ts";
import { createClock } from "./clock.ts";

const MINUTE = 60_000;
// A wall-clock instant 20s past a minute boundary.
const BOUNDARY = Math.floor(1_700_000_000_000 / MINUTE) * MINUTE;
const T0 = BOUNDARY + 20_000;

// A wake source the test fires by hand, standing in for the web's
// visibilitychange and native's AppState.
let wakeListeners: Set<() => void>;
let visible = true;
const clock = createClock({
  isVisible: () => visible,
  subscribe: (onChange) => {
    wakeListeners.add(onChange);
    return () => wakeListeners.delete(onChange);
  },
});

let renders = 0;
let latest: number;
function Probe(options: ClientClockOptions) {
  renders += 1;
  latest = useClientClock(clock, options);
  return null;
}

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  renders = 0;
  visible = true;
  wakeListeners = new Set();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function mount(options: ClientClockOptions = {}) {
  act(() => {
    root.render(createElement(Probe, options));
  });
}

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

test("roundedClock rounds to the requested side of the bucket", () => {
  expect(roundedClock(T0, MINUTE, "down")).toBe(BOUNDARY);
  expect(roundedClock(T0, MINUTE, "up")).toBe(BOUNDARY + MINUTE);
  expect(roundedClock(BOUNDARY, MINUTE, "up")).toBe(BOUNDARY);
});

test("ticks on the minute boundary, not a minute after mount", () => {
  mount();
  expect(latest).toBe(BOUNDARY);
  const rendersAfterMount = renders;

  // 39s later we are 1s short of the boundary: no change, no re-render.
  advance(39_000);
  expect(latest).toBe(BOUNDARY);
  expect(renders).toBe(rendersAfterMount);

  // Crossing the boundary flips the value once.
  advance(2_000);
  expect(latest).toBe(BOUNDARY + MINUTE);
  expect(renders).toBe(rendersAfterMount + 1);

  // And the next tick is again aligned to the boundary.
  advance(MINUTE);
  expect(latest).toBe(BOUNDARY + 2 * MINUTE);
});

test("rounding up reports the far side of the bucket and advances at the boundary", () => {
  mount({ round: "up" });
  expect(latest).toBe(BOUNDARY + MINUTE);
  advance(40_000);
  expect(latest).toBe(BOUNDARY + MINUTE);
  advance(1_000);
  expect(latest).toBe(BOUNDARY + 2 * MINUTE);
});

test("rounding up never falls behind after a wake exactly on the boundary", () => {
  mount({ round: "up" });
  vi.setSystemTime(BOUNDARY + MINUTE);
  act(() => {
    for (const refresh of wakeListeners) refresh();
  });
  expect(latest).toBe(BOUNDARY + MINUTE);
  advance(1);
  expect(latest).toBe(BOUNDARY + 2 * MINUTE);
});

test("re-reads the clock when the wake source fires after a stalled timer", () => {
  mount();
  expect(latest).toBe(BOUNDARY);
  // Jump the system clock without running timers, as a suspended app or a
  // throttled background tab would leave it.
  vi.setSystemTime(T0 + 5 * MINUTE);
  expect(latest).toBe(BOUNDARY);
  act(() => {
    for (const refresh of wakeListeners) refresh();
  });
  expect(latest).toBe(BOUNDARY + 5 * MINUTE);
});

test("a disabled clock neither ticks nor listens for wake until enabled", () => {
  mount({ enabled: false });
  expect(latest).toBe(BOUNDARY);
  expect(wakeListeners.size).toBe(0);
  const rendersAfterMount = renders;

  // Five boundaries pass: no re-render, no new value.
  advance(5 * MINUTE);
  expect(latest).toBe(BOUNDARY);
  expect(renders).toBe(rendersAfterMount);

  // Enabling reads the real time at once and starts listening.
  mount({ enabled: true });
  expect(latest).toBe(BOUNDARY + 5 * MINUTE);
  expect(wakeListeners.size).toBe(1);
});

test("unsubscribes from the wake source on unmount", () => {
  mount();
  expect(wakeListeners.size).toBe(1);
  act(() => {
    root.unmount();
  });
  expect(wakeListeners.size).toBe(0);
  // afterEach unmounts again; give it a fresh root to unmount.
  root = createRoot(container);
});

function setVisible(next: boolean) {
  visible = next;
  act(() => {
    for (const change of wakeListeners) change();
  });
}

test("a hidden app sets no timer and catches up when shown", () => {
  mount();
  setVisible(false);
  expect(vi.getTimerCount()).toBe(0);
  const rendersWhileHidden = renders;
  advance(5 * MINUTE);
  expect(renders).toBe(rendersWhileHidden);
  setVisible(true);
  expect(latest).toBe(BOUNDARY + 5 * MINUTE);
  expect(vi.getTimerCount()).toBe(1);
});

test("waking measures the wait again after the timer stood still", () => {
  mount();
  // 30s pass asleep, inside the same minute. 10s remain of it.
  vi.setSystemTime(T0 + 30_000);
  act(() => {
    for (const refresh of wakeListeners) refresh();
  });
  advance(10_001);
  expect(latest).toBe(BOUNDARY + MINUTE);
});

test("many readers share one timer and one wake listener", () => {
  act(() => {
    root.render([
      createElement(Probe, { key: 1 }),
      createElement(Probe, { key: 2, round: "up" }),
      createElement(Probe, { key: 3, resolutionMs: 1000 }),
    ]);
  });
  expect(vi.getTimerCount()).toBe(1);
  expect(wakeListeners.size).toBe(1);
  const rendersAfterMount = renders;
  // Only the one-second reader has anything new to show.
  advance(1001);
  expect(renders).toBe(rendersAfterMount + 1);
});

// Steps the device clock back without waking the app, then renders.
function stepBackTo(at: number, element: ReactElement) {
  vi.setSystemTime(at);
  act(() => root.render(element));
}

test("a minute rendered again after the clock steps back still moves on", () => {
  mount();
  stepBackTo(BOUNDARY - 10_000, createElement(Probe, { enabled: true }));
  expect(latest).toBe(BOUNDARY - MINUTE);
  advance(MINUTE);
  expect(latest).toBe(BOUNDARY);
});

test("a reader leaving after the clock steps back does not hold up the rest", () => {
  const second = createElement(Probe, { key: 1, resolutionMs: 1000 });
  const other = createElement(Probe, { key: 2 });
  act(() => root.render([other, second]));
  vi.setSystemTime(T0 - 10 * MINUTE);
  act(() => root.render([second]));
  advance(1001);
  expect(latest).toBe(T0 - 10 * MINUTE + 1000);
});

test("a distant deadline notices a clock correction within a minute", () => {
  let passed: boolean | undefined;
  function Deadline() {
    passed = useHasPassed(clock, T0 + 10 * MINUTE);
    return null;
  }
  act(() => root.render(createElement(Deadline)));
  vi.setSystemTime(T0 + 10 * MINUTE);
  advance(MINUTE);
  expect(passed).toBe(true);
});

test("a deadline passes again after the clock steps back", () => {
  let passed: boolean | undefined;
  function Deadline(_: { update: number }) {
    passed = useHasPassed(clock, T0 + 5000);
    return null;
  }
  act(() => root.render(createElement(Deadline, { update: 1 })));
  advance(5001);
  expect(passed).toBe(true);
  stepBackTo(T0, createElement(Deadline, { update: 2 }));
  expect(passed).toBe(false);
  advance(5001);
  expect(passed).toBe(true);
});

test("a reader that joins after the clock jumps ahead ticks on time", () => {
  const minute = createElement(Probe, { key: 1 });
  act(() => root.render([minute]));
  vi.setSystemTime(T0 + MINUTE);
  let second: number | undefined;
  function Second() {
    second = useClientClock(clock, { resolutionMs: 1000 });
    return null;
  }
  act(() => root.render([minute, createElement(Second, { key: 2 })]));
  expect(second).toBe(T0 + MINUTE);
  advance(1001);
  expect(second).toBe(T0 + MINUTE + 1000);
});

test("a deadline re-renders once, when it passes", () => {
  let passed: boolean | undefined;
  function Deadline() {
    renders += 1;
    passed = useHasPassed(clock, T0 + 5000);
    return null;
  }
  act(() => root.render(createElement(Deadline)));
  renders = 0;
  advance(5000);
  expect([passed, renders]).toEqual([false, 0]);
  advance(1);
  expect([passed, renders]).toEqual([true, 1]);
  advance(MINUTE);
  expect(renders).toBe(1);
  expect(vi.getTimerCount()).toBe(0);
});
