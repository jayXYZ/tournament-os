// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { RoundTimer } from "./types.ts";
import { createClock } from "./clock.ts";
import { useRoundTimer } from "./use-round-timer.ts";

// Ends 400ms after a whole second of the wall clock.
const T0 = 1_700_000_000_000;
const endsAt = T0 + 3400;
const running = {
  kind: "running",
  endsAt,
  durationMs: 60_000,
  startedAt: endsAt - 60_000,
} as RoundTimer;

const clock = createClock({ isVisible: () => true, subscribe: () => () => {} });
type Options = Parameters<typeof useRoundTimer>[2];
let latest: ReturnType<typeof useRoundTimer>;
let renders: number;
function Probe({ timer, ...options }: { timer: RoundTimer | null } & Options) {
  renders += 1;
  latest = useRoundTimer(clock, timer, options);
  return null;
}
let root: Root;
const render = (timer: RoundTimer | null, options: Options = {}) =>
  act(() => root.render(createElement(Probe, { timer, ...options })));
const advance = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  renders = 0;
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("changes with the round's own seconds and renders once for each", () => {
  render(running);
  expect(latest.formatted).toBe("0:04");
  advance(400);
  expect(latest.formatted).toBe("0:04");
  advance(1);
  expect(latest.formatted).toBe("0:03");
  advance(1000);
  advance(1000);
  expect(latest.formatted).toBe("0:01");
  expect(latest.phase).toBe("running");
  expect(renders).toBe(4);
});

test("turns to overtime as time runs out and then counts up", () => {
  render(running);
  advance(3401);
  expect(latest).toMatchObject({ formatted: "+0:00", phase: "overtime" });
  expect(latest.remainingMs).toBeLessThan(0);
  advance(1000);
  expect(latest.formatted).toBe("+0:01");
});

test("a countdown first shown at exactly zero still turns to overtime", () => {
  vi.setSystemTime(endsAt);
  render(running);
  expect(latest).toMatchObject({ formatted: "0:00", phase: "running" });
  advance(1);
  expect(latest).toMatchObject({ formatted: "+0:00", phase: "overtime" });
});

test("an extension moves the deadline and its seconds", () => {
  render(running, {
    extension: { extensionMs: 60_000, overtimeCreditMs: 250 },
  });
  expect(latest).toMatchObject({ formatted: "1:04", extensionMs: 60_000 });
  advance(651);
  expect(latest.formatted).toBe("1:03");
});

test("a paused, missing or hidden timer does not tick", () => {
  render({
    kind: "paused",
    remainingMs: -1500,
    durationMs: 60_000,
    startedAt: T0,
  } as RoundTimer);
  expect(latest).toMatchObject({ formatted: "+0:01", phase: "paused" });
  expect(vi.getTimerCount()).toBe(0);
  render(null);
  expect(latest.phase).toBe("idle");
  expect(vi.getTimerCount()).toBe(0);
  render(running, { enabled: false });
  expect(vi.getTimerCount()).toBe(0);
  vi.setSystemTime(T0 + 2000);
  render(running, { enabled: true });
  expect(latest.formatted).toBe("0:02");
});
