// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { BUILT_IN } from "@paper-pairings/broadcast-renderer";
import { getFunctionName } from "convex/server";
import { App } from "./app";
import type { ConvexClient } from "convex/browser";
import type { FunctionReference } from "convex/server";
import type { MatchData } from "@paper-pairings/broadcast-renderer";

vi.mock("@paper-pairings/broadcast-renderer", async (original) => ({
  ...(await original<object>()),
  MatchOverlay: ({ data }: { data: MatchData }) => {
    if (data.event === "broken") throw new Error("layout");
    return <p>{data.event}</p>;
  },
}));

afterEach(() => vi.restoreAllMocks());

test("an overlay paints nothing until it has data and goes blank when it fails", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "error").mockImplementation(() => {});
  let push: (data: MatchData | null) => void = () => {};
  const client = {
    onUpdate: (
      query: FunctionReference<"query">,
      _args: unknown,
      onUpdate: (value: unknown) => void,
    ) => {
      if (getFunctionName(query).endsWith("look")) onUpdate(BUILT_IN);
      else push = onUpdate;
      return () => {};
    },
  } as unknown as ConvexClient;
  const box = document.createElement("div");
  const root = createRoot(box, { onCaughtError: () => {} });
  const route = { kind: "match", code: "ABC123" } as const;
  // A look is drawn a moment after it arrives.
  const settle = (run: () => void) => act(() => Promise.resolve(run()));
  await settle(() =>
    root.render(<App client={client} guides={false} route={route} />),
  );
  expect(box.innerHTML).toBe("");

  const show = (event: string | null) =>
    settle(() =>
      push({ palette: "dark", event, commentators: [], match: null }),
    );
  await show("broken");
  expect(box.innerHTML).toBe("");
  await show("Regional");
  expect(box.textContent).toBe("Regional");
  await show("broken");
  expect(box.innerHTML).toBe("");
  await show("Open");
  expect(box.textContent).toBe("Open");
  await settle(() => push(null));
  expect(box.innerHTML).toBe("");
  act(() => root.unmount());
});
