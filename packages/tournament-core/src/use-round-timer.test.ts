// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { useRoundTimer } from "./use-round-timer";

test("a timer out of sight stops ticking and is right again once visible", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  const root = createRoot(document.createElement("div"));
  const startedAt = Date.now();
  const timer = {
    kind: "running" as const,
    startedAt,
    durationMs: 90_000,
    endsAt: startedAt + 90_000,
  };
  let formatted = "";
  let renders = 0;
  function Probe({ visible }: { visible?: boolean }) {
    renders++;
    formatted = useRoundTimer(timer, null, visible).formatted;
    return null;
  }
  const render = (visible?: boolean) =>
    act(() => root.render(createElement(Probe, { visible })));
  try {
    render();
    act(() => vi.advanceTimersByTime(10_000));
    expect(formatted).toBe("1:20");
    render(false);
    const hidden = renders;
    expect(vi.getTimerCount()).toBe(0);
    act(() => vi.advanceTimersByTime(20_000));
    expect(renders).toBe(hidden);
    render(true);
    expect(formatted).toBe("1:00");
    act(() => vi.advanceTimersByTime(1000));
    expect(formatted).toBe("0:59");
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
