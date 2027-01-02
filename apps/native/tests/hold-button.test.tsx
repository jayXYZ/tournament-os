import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Animated } from "react-native";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { HoldButton } from "@/components/hold-button";

vi.mock("@/lib/reduced-motion", () => ({ useReducedMotion: () => false }));

// Stand in for the native driver, which reports back after a delay. The tests
// decide when each animation ends.
type Run = { toValue: unknown; end: (finished: boolean) => void };
let runs: Run[];
let root: Root;
const confirm = vi.fn();
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  runs = [];
  confirm.mockReset().mockResolvedValue(undefined);
  vi.spyOn(Animated, "timing").mockImplementation((_value, config) => {
    expect(config.useNativeDriver).toBe(true);
    return {
      start: (done?: (result: { finished: boolean }) => void) =>
        runs.push({
          toValue: config.toValue,
          end: (finished) => done?.({ finished }),
        }),
      stop: () => {},
      reset: () => {},
    } as unknown as ReturnType<typeof Animated.timing>;
  });
  vi.spyOn(Animated, "loop").mockReturnValue({
    start: () => {},
    stop: () => {},
    reset: () => {},
  } as unknown as ReturnType<typeof Animated.loop>);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  act(() => root.render(<HoldButton label="Hold" onConfirm={confirm} />));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function touch(type: "mousedown" | "mouseup") {
  const target = document.querySelector("[role=button]")!;
  act(() => {
    target.dispatchEvent(
      new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }),
    );
  });
}
const end = (run: Run, finished = true) => act(async () => run.end(finished));

test("a full hold confirms once", async () => {
  touch("mousedown");
  await vi.waitFor(() => expect(runs).toHaveLength(1));
  expect(confirm).not.toHaveBeenCalled();
  await end(runs[0]);
  expect(confirm).toHaveBeenCalledOnce();
});

// React Native drops the callback of a stopped fill. The button doesn't rely on it.
test("a fill that reports its end after the release does not confirm", async () => {
  touch("mousedown");
  await vi.waitFor(() => expect(runs).toHaveLength(1));
  touch("mouseup");
  await end(runs[0]);
  expect(confirm).not.toHaveBeenCalled();
});

// Reading a native value takes time. Collect the answers so a test can send
// them late.
function holdAnswers() {
  const late: ((value: number) => void)[] = [];
  vi.spyOn(Animated.Value.prototype, "stopAnimation").mockImplementation(
    (answer) => {
      if (answer) late.push(answer);
    },
  );
  return late;
}

test("a button that is gone ignores late callbacks", async () => {
  const late = holdAnswers();
  touch("mousedown");
  await vi.waitFor(() => expect(runs).toHaveLength(1));
  act(() => root.render(null));
  await end(runs[0]);
  expect(confirm).not.toHaveBeenCalled();

  act(() => root.render(<HoldButton label="Hold" onConfirm={confirm} />));
  touch("mousedown");
  await vi.waitFor(() => expect(runs).toHaveLength(2));
  touch("mouseup");
  await vi.waitFor(() => expect(late).toHaveLength(1));
  act(() => root.render(null));
  act(() => late[0](0.5));
  // No rewind started.
  expect(runs).toHaveLength(2);
});

test("a late answer from an earlier release leaves the next hold alone", async () => {
  const late = holdAnswers();
  touch("mousedown");
  await vi.waitFor(() => expect(runs).toHaveLength(1));
  touch("mouseup");
  await vi.waitFor(() => expect(late).toHaveLength(1));
  touch("mousedown");
  await vi.waitFor(() => expect(runs).toHaveLength(2));
  act(() => late[0](0.5));
  // No rewind started over the new fill.
  expect(runs.map((run) => run.toValue)).toEqual([1, 1]);
  await end(runs[1]);
  expect(confirm).toHaveBeenCalledOnce();
});
