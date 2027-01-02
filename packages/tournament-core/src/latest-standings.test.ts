// @vitest-environment jsdom
import type { Id } from "@paper-pairings/backend/convex/_generated/dataModel";
import { type FunctionReference, getFunctionName } from "convex/server";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const OPEN = "tournaments/publicResults:getPublicStandings";
const KEY = "tournaments/player:getStandingsKey";
const RESTRICTED = "tournaments/player:getStandingsTable";
const OWN = "tournaments/player:getMyStanding";
const auth = { isAuthenticated: true, isLoading: false };
const results = new Map<string, unknown>();
let asked: Record<string, unknown> = {};
vi.mock("convex/react", () => ({
  useConvexAuth: () => auth,
  useQuery: (query: FunctionReference<"query">, args: unknown) => {
    const name = getFunctionName(query);
    asked[name] = args;
    return args === "skip" ? undefined : results.get(name);
  },
}));
const { useLatestStandings } = await import("./hooks");

const _id = "event" as Id<"tournaments">;
const table = {
  roundNumber: 1,
  roundName: "Round 1",
  version: "1.5",
  rows: [
    { rank: 1, name: "Sam Lee" },
    { rank: 2, name: "Sam Lee" },
  ],
};
let latest: ReturnType<typeof useLatestStandings>;
function Probe({
  standingsOpen,
  id,
}: {
  standingsOpen: boolean;
  id: Id<"tournaments">;
}) {
  latest = useLatestStandings({
    tournament: { _id: id, publicCode: "ABC123" },
    publication: { standingsOpen },
  });
  return null;
}
let root: Root;
function render(standingsOpen: boolean, id = _id) {
  asked = {};
  act(() => root.render(createElement(Probe, { standingsOpen, id })));
  return latest?.rows.map((row) => row.isMe);
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.assign(auth, { isAuthenticated: true, isLoading: false });
  results.clear();
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

test("open standings use the event page's query with only the public code", () => {
  results.set(OPEN, { standings: table });
  results.set(OWN, { version: "1.5", rank: 2 });
  expect(render(true)).toEqual([false, true]);
  expect(asked).toEqual({
    [OPEN]: { publicCode: "ABC123" },
    [KEY]: "skip",
    [RESTRICTED]: "skip",
    [OWN]: { tournamentId: _id },
  });
});

test("restricted standings use only authorized queries", () => {
  results.set(OWN, { version: "1.5", rank: 1 });
  expect(render(false)).toBeUndefined();
  expect(asked[RESTRICTED]).toBe("skip");
  results.set(KEY, { key: "first", roundNumber: 1 });
  results.set(RESTRICTED, table);
  expect(render(false)).toEqual([true, false]);
  expect(asked).toEqual({
    [OPEN]: "skip",
    [KEY]: { tournamentId: _id },
    [RESTRICTED]: { tournamentId: _id, key: "first" },
    [OWN]: { tournamentId: _id },
  });
});

test("restricted standings are empty without a key and loading with an old one", () => {
  results.set(OWN, null);
  results.set(KEY, null);
  render(false);
  expect(latest).toBeNull();
  results.set(KEY, { key: "first", roundNumber: 1 });
  results.set(RESTRICTED, null);
  render(false);
  expect(latest).toBeUndefined();
});

test("restricted standings stay up while the next table loads", () => {
  results.set(OWN, { version: "1.5", rank: 1 });
  results.set(KEY, { key: "first", roundNumber: 1 });
  results.set(RESTRICTED, table);
  expect(render(false)).toEqual([true, false]);
  // The old key closes before the new one is known, then the new table loads.
  results.set(RESTRICTED, null);
  results.set(OWN, { version: "2.6", rank: 2 });
  expect(render(false)).toEqual([true, false]);
  results.set(KEY, { key: "second", roundNumber: 2 });
  results.delete(RESTRICTED);
  expect(render(false)).toEqual([true, false]);
  results.set(RESTRICTED, { ...table, roundNumber: 2, version: "2.6" });
  expect(render(false)).toEqual([false, true]);
  // Losing the key takes the table away at once, and none comes back.
  results.set(KEY, null);
  render(false);
  expect(latest).toBeNull();
  results.set(KEY, { key: "third", roundNumber: 3 });
  results.delete(RESTRICTED);
  expect(render(false)).toBeUndefined();
});

test("a rewind takes the withdrawn round's table away while the earlier one loads", () => {
  results.set(OWN, { version: "2.6", rank: 1 });
  results.set(KEY, { key: "second", roundNumber: 2 });
  results.set(RESTRICTED, { ...table, roundNumber: 2, version: "2.6" });
  expect(render(false)).toEqual([true, false]);
  results.set(KEY, { key: "first", roundNumber: 1 });
  results.delete(RESTRICTED);
  expect(render(false)).toBeUndefined();
  results.set(OWN, { version: "1.5", rank: 2 });
  results.set(RESTRICTED, table);
  expect(render(false)).toEqual([false, true]);
});

test("another event's restricted standings never stand in", () => {
  results.set(OWN, { version: "1.5", rank: 1 });
  results.set(KEY, { key: "first", roundNumber: 1 });
  results.set(RESTRICTED, table);
  expect(render(false)).toEqual([true, false]);
  results.delete(RESTRICTED);
  expect(render(false, "other" as Id<"tournaments">)).toBeUndefined();
});

test("loads until both reads arrive, then marks nobody without a place", () => {
  expect(render(true)).toBeUndefined();
  results.set(OPEN, { standings: table });
  expect(render(true)).toBeUndefined();
  results.set(OWN, null);
  expect(render(true)).toEqual([false, false]);
});

test("a place from another version of the table marks nobody", () => {
  results.set(OPEN, { standings: table });
  results.set(OWN, { version: "1.4", rank: 1 });
  expect(render(true)).toEqual([false, false]);
});

test("nothing released reads as an empty table, a refusal as loading", () => {
  results.set(OWN, null);
  results.set(OPEN, { standings: null });
  render(true);
  expect(latest).toBeNull();
  results.set(OPEN, null);
  render(true);
  expect(latest).toBeUndefined();
});

test("closing an event to the public drops the shared rows at once", () => {
  results.set(OPEN, { standings: table });
  results.set(OWN, { version: "1.5", rank: 1 });
  expect(render(true)).toEqual([true, false]);
  expect(render(false)).toBeUndefined();
});

test.each([
  ["signed out", { isAuthenticated: false, isLoading: false }],
  ["reconnecting", { isAuthenticated: false, isLoading: true }],
])("%s keeps no previous marker or restricted rows", (_name, state) => {
  results.set(OPEN, { standings: table });
  results.set(KEY, { key: "first", roundNumber: 1 });
  results.set(RESTRICTED, table);
  results.set(OWN, { version: "1.5", rank: 1 });
  expect(render(true)).toEqual([true, false]);
  Object.assign(auth, state);
  expect(render(true)).toBeUndefined();
  expect(asked[OWN]).toBe("skip");
  expect(render(false)).toBeUndefined();
  expect(asked[KEY]).toBe("skip");
  expect(asked[RESTRICTED]).toBe("skip");
});
