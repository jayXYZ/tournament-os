// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { App } from "./app";
import type { ConvexClient } from "convex/browser";
import type { MatchData } from "./output";

vi.mock("./match-overlay", () => ({
  MatchOverlay: ({ data }: { data: MatchData }) => {
    if (data.event === "broken") throw new Error("layout");
    return <p>{data.event}</p>;
  },
}));

afterEach(() => vi.restoreAllMocks());

test("an overlay paints nothing until it has data and goes blank when it fails", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "error").mockImplementation(() => {});
  let push: (data: MatchData | null) => void = () => {};
  const client = {
    onUpdate: (_query: unknown, _args: unknown, onData: typeof push) => {
      push = onData;
      return () => {};
    },
  } as unknown as ConvexClient;
  const box = document.createElement("div");
  const root = createRoot(box, { onCaughtError: () => {} });
  const route = { kind: "match", code: "ABC123" } as const;
  act(() => root.render(<App client={client} guides={false} route={route} />));
  expect(box.innerHTML).toBe("");

  const show = (event: string | null) =>
    act(() => push({ palette: "dark", event, commentators: [], match: null }));
  show("broken");
  expect(box.innerHTML).toBe("");
  show("Regional");
  expect(box.textContent).toBe("Regional");
  show("broken");
  expect(box.innerHTML).toBe("");
  show("Open");
  expect(box.textContent).toBe("Open");
  act(() => push(null));
  expect(box.innerHTML).toBe("");
  act(() => root.unmount());
});
