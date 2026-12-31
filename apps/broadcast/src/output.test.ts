// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { BUILT_IN, LONGEST_WAIT_MS } from "@paper-pairings/broadcast-renderer";
import { getFunctionName } from "convex/server";
import { SAVED_DATA_LIMIT_MS, openOutput } from "./output";
import type { ConvexClient } from "convex/browser";
import type { FunctionReference } from "convex/server";
import type {
  Look,
  MatchData,
  OutputData,
} from "@paper-pairings/broadcast-renderer";
import type { Opened } from "./output";

const route = { kind: "match", code: "ABC123" } as const;
const match: MatchData = {
  palette: "dark",
  event: "Regional",
  commentators: [],
  match: null,
};
const plain = { data: match, look: BUILT_IN };
const template: Look = { kind: "template", layers: [] };

function open(first: Look | null = BUILT_IN) {
  let push: (data: OutputData | null) => void = () => {};
  let fail: (error: Error) => void = () => {};
  let pushLook: (look: Look | null) => void = () => {};
  let failLook = fail;
  let connected = true;
  const report = vi.fn(() => Promise.resolve(null));
  const client = {
    onUpdate: (
      query: FunctionReference<"query">,
      _args: unknown,
      onUpdate: (value: any) => void,
      onError: typeof fail,
    ) => {
      if (getFunctionName(query).endsWith("look")) {
        pushLook = onUpdate;
        failLook = onError;
        if (first) pushLook(first);
      } else {
        push = onUpdate;
        fail = onError;
      }
      return () => {};
    },
    connectionState: () => ({ isWebSocketConnected: connected }),
    mutation: report,
  } as unknown as ConvexClient;
  const shown: Array<Opened | null> = [];
  const { close, keepLook } = openOutput(client, route, (opened) =>
    shown.push(opened),
  );
  return {
    close,
    keepLook,
    report,
    shown,
    push: (data: OutputData | null) => push(data),
    fail: () => fail(new Error("Server Error")),
    look: (look: Look | null) => pushLook(look),
    failLook: () => failLook(new Error("Server Error")),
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
  expect(open().shown).toEqual([plain]);
});

test("a saved picture expires, but not while an unchanged overlay stays connected", () => {
  const first = open();
  first.push(match);
  vi.advanceTimersByTime(3 * SAVED_DATA_LIMIT_MS);
  expect(open().shown).toEqual([plain]);

  first.connect(false);
  vi.advanceTimersByTime(SAVED_DATA_LIMIT_MS + 1000);
  first.close();
  expect(open().shown).toEqual([]);
});

test("a design that arrives without internet does not renew an old match", () => {
  const first = open();
  first.push(match);
  first.look(template);
  first.connect(false);
  vi.advanceTimersByTime(SAVED_DATA_LIMIT_MS - 1000);
  first.keepLook(template);
  expect(open().shown).toEqual([{ data: match, look: template }]);
  vi.advanceTimersByTime(1000);
  first.keepLook(template);
  first.close();
  expect(open().shown).toEqual([]);
});

test("a replaced link goes blank and leaves nothing saved", () => {
  const first = open();
  first.push(match);
  first.push(null);
  vi.advanceTimersByTime(60_000);
  first.close();
  expect(first.shown).toEqual([plain, null]);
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
  expect(obs.shown).toEqual([plain]);
  expect(obs.report).not.toHaveBeenCalled();
  expect(open().shown).toEqual([]);

  obs.push(match);
  vi.advanceTimersByTime(60_000);
  expect(obs.report).toHaveBeenCalled();
  obs.close();
});

test("a source draws nothing until it knows its look, and keeps the last one", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const first = open(null);
  first.push(match);
  expect(first.shown).toEqual([]);
  first.look(template);
  const styled = { data: match, look: template };
  expect(first.shown).toEqual([styled]);
  first.keepLook(template);
  first.failLook();
  first.close();
  // Offline, the design comes back with the match.
  const second = open(null);
  expect(second.shown).toEqual([styled]);
  second.push(match);
  expect(second.shown).toEqual([styled, styled]);
  second.push(null);
  second.close();

  // A design that cannot be read must not cost the overlay.
  const third = open(null);
  third.push(match);
  third.failLook();
  expect(third.shown).toEqual([plain]);
  third.close();
});

test("a source that never hears its look draws the built-in one", () => {
  const source = open(null);
  source.push(match);
  source.connect(false);
  // A refresh does not have to wait for it.
  expect(open(null).shown).toEqual([plain]);
  vi.advanceTimersByTime(LONGEST_WAIT_MS - 1);
  expect(source.shown).toEqual([]);
  vi.advanceTimersByTime(1);
  expect(source.shown).toEqual([plain]);
  source.look(template);
  expect(source.shown.at(-1)).toEqual({ data: match, look: template });
  source.close();
  expect(open(null).shown).toEqual([plain]);
});

test("a design that never finished loading does not replace the saved one", () => {
  const offline = () => {
    const source = open(null);
    source.close();
    return source.shown;
  };
  const first = open();
  first.push(match);
  first.keepLook(BUILT_IN);
  first.look(template);
  // Its files are not here yet, and the match goes on.
  const later = { ...match, event: "Open" };
  first.push(later);
  vi.advanceTimersByTime(60_000);
  expect(first.shown.at(-1)).toEqual({ data: later, look: template });
  expect(offline()).toEqual([{ data: later, look: BUILT_IN }]);
  first.keepLook(template);
  first.close();
  expect(offline()).toEqual([{ data: later, look: template }]);
});
