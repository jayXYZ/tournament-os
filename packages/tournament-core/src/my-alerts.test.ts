// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";

const auth = { isAuthenticated: true, isLoading: false };
const read = vi.fn();
vi.mock("convex/react", () => ({
  useConvexAuth: () => auth,
  useQuery_experimental: read,
}));
const { useMyAlerts } = await import("./my-alerts");

test("a failed alert read reports nothing and never throws", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const seen: unknown[] = [];
  const Probe = () => {
    seen.push(useMyAlerts(3));
    return null;
  };
  const root = createRoot(document.createElement("div"));
  for (const result of [
    { status: "pending" },
    { status: "error", error: new Error("Server Error") },
    { status: "success", data: [] },
  ]) {
    read.mockReturnValue(result);
    act(() => root.render(createElement(Probe)));
  }
  expect(seen).toEqual([undefined, undefined, []]);
  expect(read.mock.lastCall![0]).toMatchObject({ args: { observation: 3 } });
  // With it, the real hook throws the error instead of returning it.
  expect(read.mock.lastCall![0]).not.toHaveProperty("throwOnError", true);
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
