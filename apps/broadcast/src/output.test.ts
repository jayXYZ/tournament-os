// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { SAVED_DATA_LIMIT_MS, openOutput } from "./output";
import type { ConvexClient } from "convex/browser";
import type { MatchData, OutputData } from "./output";

const route = { kind: "match", code: "ABC123" } as const;
const match: MatchData = {
  palette: "dark",
  event: "Regional",
  commentators: [],
  match: null,
};

function open() {
  let push: (data: OutputData | null) => void = () => {};
  let fail: (error: Error) => void = () => {};
  let connected = true;
  const report = vi.fn(() => Promise.resolve(null));
  const client = {
    onUpdate: (
      _query: unknown,
      _args: unknown,
      onData: typeof push,
      onError: typeof fail,
    ) => {
      push = onData;
      fail = onError;
      return () => {};
    },
    connectionState: () => ({ isWebSocketConnected: connected }),
    mutation: report,
  } as unknown as ConvexClient;
  const shown: Array<OutputData | null> = [];
  const close = openOutput(client, route, (data) => shown.push(data));
  return {
    close,
    report,
    shown,
    push: (data: OutputData | null) => push(data),
    fail: () => fail(new Error("Server Error")),
    connect: (value: boolean) => (connected = value),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  // Newer Node versions define an unusable localStorage of their own.
  const { jsdom } = globalThis as unknown as { jsdom: { window: Window } };
  vi.stubGlobal("localStorage", jsdom.window.localStorage);
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (window as { obsstudio?: unknown }).obsstudio;
});

test("a source refreshed with no internet starts on its last picture", () => {
  const first = open();
  expect(first.shown).toEqual([]);
  first.push(match);
  first.close();
  expect(open().shown).toEqual([match]);
});

test("a saved picture expires, but not while an unchanged overlay stays connected", () => {
  const first = open();
  first.push(match);
  vi.advanceTimersByTime(3 * SAVED_DATA_LIMIT_MS);
  expect(open().shown).toEqual([match]);

  first.connect(false);
  vi.advanceTimersByTime(SAVED_DATA_LIMIT_MS + 1000);
  first.close();
  expect(open().shown).toEqual([]);
});

test("a replaced link goes blank and leaves nothing saved", () => {
  const first = open();
  first.push(match);
  first.push(null);
  vi.advanceTimersByTime(60_000);
  first.close();
  expect(first.shown).toEqual([match, null]);
  expect(localStorage).toHaveLength(0);
});

test("only a connected OBS source reports itself", () => {
  const browser = open();
  browser.push(match);
  vi.advanceTimersByTime(120_000);
  expect(browser.report).not.toHaveBeenCalled();
  browser.close();

  Object.assign(window, { obsstudio: {} });
  const obs = open();
  vi.advanceTimersByTime(60_000);
  expect(obs.report).not.toHaveBeenCalled();
  obs.push(match);
  vi.advanceTimersByTime(60_000);
  expect(obs.report).toHaveBeenCalledTimes(1);
  obs.connect(false);
  vi.advanceTimersByTime(120_000);
  expect(obs.report).toHaveBeenCalledTimes(1);
  obs.close();
});

test("a source whose query fails keeps its picture but stops reporting", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  Object.assign(window, { obsstudio: {} });
  const obs = open();
  obs.push(match);
  obs.fail();
  vi.advanceTimersByTime(SAVED_DATA_LIMIT_MS + 1000);
  expect(obs.shown).toEqual([match]);
  expect(obs.report).not.toHaveBeenCalled();
  expect(open().shown).toEqual([]);

  obs.push(match);
  vi.advanceTimersByTime(60_000);
  expect(obs.report).toHaveBeenCalled();
  obs.close();
});
