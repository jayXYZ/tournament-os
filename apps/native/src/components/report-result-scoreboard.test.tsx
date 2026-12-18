import { act } from "react";
import type { ReactNode, Ref } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CurrentMatchAction } from "@paper-pairings/core";
import type { Id } from "@paper-pairings/backend/convex/_generated/dataModel";
import {
  ReportResultScoreboard,
  useScoreEntry,
  scoreKey,
} from "./report-result-scoreboard";

const dimensions = vi.hoisted(() => ({ fontScale: 1 }));
const report = vi.hoisted(() => vi.fn());
const focus = vi.hoisted(() => vi.fn());
vi.mock("@paper-pairings/core", async (original) => ({
  ...(await original<typeof import("@paper-pairings/core")>()),
  useReportResult: () => report,
}));
vi.mock("@/lib/typography", () => ({ useNumeralFont: () => null }));

// Map native gestures to DOM events. The real scoreboard, Button and shared
// editor run together, without a device, fonts or a signed-in session.
vi.mock("react-native", () => {
  type Children = { children: ReactNode };
  const box = ({ children }: Children) => <div>{children}</div>;
  return {
    Platform: { OS: "android" },
    useWindowDimensions: () => dimensions,
    AccessibilityInfo: {
      isReduceMotionEnabled: async () => true,
      addEventListener: () => ({ remove: vi.fn() }),
      announceForAccessibility: vi.fn(),
      sendAccessibilityEvent: focus,
    },
    Animated: {
      Value: class {
        interpolate() {
          return 0;
        }
        stopAnimation(done?: (value: number) => void) {
          done?.(0);
        }
        setValue() {}
      },
      View: () => null,
    },
    StyleSheet: { create: (styles: unknown) => styles },
    Text: box,
    View: ({
      ref,
      children,
      accessibilityLabel,
      onAccessibilityAction,
    }: Children & {
      ref?: Ref<HTMLDivElement>;
      accessibilityLabel?: string;
      onAccessibilityAction?: (event: {
        nativeEvent: { actionName: string };
      }) => void;
    }) => (
      <div ref={ref}>
        {onAccessibilityAction && (
          <button
            onClick={() =>
              onAccessibilityAction({
                nativeEvent: { actionName: "increment" },
              })
            }
          >
            Increase {accessibilityLabel}
          </button>
        )}
        {children}
      </div>
    ),
    ScrollView: box,
    ActivityIndicator: () => null,
    Modal: ({
      children,
      onRequestClose,
      visible,
    }: Children & { visible: boolean; onRequestClose: () => void }) =>
      visible && (
        <div role="dialog">
          <button onClick={onRequestClose}>Dismiss</button>
          {children}
        </div>
      ),
    Pressable: ({
      ref,
      children,
      onPress,
      onLongPress,
      onAccessibilityTap,
      accessibilityLabel,
      disabled,
    }: Children & {
      ref?: Ref<HTMLButtonElement>;
      onPress?: () => void;
      onLongPress?: () => void;
      onAccessibilityTap?: () => void;
      accessibilityLabel?: string;
      disabled: boolean;
    }) => (
      <button
        ref={ref}
        aria-label={accessibilityLabel}
        disabled={disabled}
        onClick={onPress ?? onAccessibilityTap}
        onContextMenu={onLongPress}
      >
        {children}
      </button>
    ),
  };
});

const action: CurrentMatchAction = {
  kind: "report",
  matchId: "match" as CurrentMatchAction["matchId"],
  bestOf: 3,
  allowDraws: true,
  opponentName: "Lee",
};
const onReported = vi.fn();

const intentional = "Submit intentional draw (0–0–3)";
let root: ReturnType<typeof createRoot>;

function Screen({
  hidden,
  match,
}: {
  hidden: boolean;
  match: CurrentMatchAction;
}) {
  const entry = useScoreEntry();
  return (
    <div hidden={hidden}>
      <ReportResultScoreboard
        key={scoreKey(match)}
        visible={!hidden}
        entry={entry}
        tournamentId={"event" as Id<"tournaments">}
        registrationId={"reg" as Id<"tournamentRegistrations">}
        action={match}
        label="Round 1"
        title="Table 1"
        subtitle="vs Lee"
        body={null}
        onReported={onReported}
      />
    </div>
  );
}

async function render(hidden = false, match = action) {
  await act(() => root.render(<Screen hidden={hidden} match={match} />));
}
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  dimensions.fontScale = 1;
  root = createRoot(document.body);
  await render();
});
afterEach(async () => {
  await act(() => root.unmount());
  vi.unstubAllGlobals();
});

async function press(label: string, hold = false) {
  const button = Array.from(document.querySelectorAll("button")).find(
    (node) => node.textContent === label,
  );
  if (!button)
    throw new Error(`Missing ${label} in ${document.body.textContent}`);
  await act(() => {
    if (hold)
      button.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    else button.click();
  });
}

test("holding or tapping reviews the shortcut and only confirmation reports", async () => {
  await press(intentional, true);
  await press("Dismiss");
  await vi.waitFor(() =>
    expect(focus).toHaveBeenLastCalledWith(
      expect.any(HTMLButtonElement),
      "focus",
    ),
  );
  await press(intentional);
  await press("No, we played");
  await vi.waitFor(() =>
    expect(focus).toHaveBeenLastCalledWith(expect.any(HTMLDivElement), "focus"),
  );
  await press("Submit result");
  expect(document.body.textContent).toContain("Did game one go to time");
  await press("Back to editing");
  await vi.waitFor(() =>
    expect(focus).toHaveBeenLastCalledWith(
      expect.any(HTMLButtonElement),
      "focus",
    ),
  );
  focus.mockClear();
  await press("Use intentional draw");
  await vi.waitFor(() =>
    expect(focus).toHaveBeenCalledWith(expect.any(HTMLButtonElement), "focus"),
  );
  await press(intentional);
  expect(report).not.toHaveBeenCalled();
  await press("Confirm 0–0–3");
  expect(report).toHaveBeenCalledExactlyOnceWith({
    matchId: "match",
    myGameWins: 0,
    opponentGameWins: 0,
    gameDraws: 3,
  });
});

test("resizing keeps the same draw dialog open and dismissible", async () => {
  await press(intentional);
  const dialog = document.querySelector("[role=dialog]");
  expect(dialog).not.toBeNull();
  dimensions.fontScale = 2;
  await render();
  expect(document.querySelector("[role=dialog]")).toBe(dialog);
  await press("Dismiss");
  expect(document.querySelector("[role=dialog]")).toBeNull();
  expect(report).not.toHaveBeenCalled();
});

test("a mounted hidden scoreboard preserves played counts and retries require fresh confirmation", async () => {
  await press(intentional);
  await press("No, we played");
  await press("−");
  await press("Submit result");
  expect(document.querySelector("[role=dialog]")).toBeNull();
  await press("+");
  await press("+");
  await render(true);
  await render();
  await press("Submit result");
  expect(document.body.textContent).toContain("Confirm the drawn match");
  expect(report).not.toHaveBeenCalled();
  focus.mockClear();
  report.mockRejectedValueOnce(new Error("offline"));
  await press("Confirm 0–0–2");
  expect(document.body.textContent).toContain("offline");
  await vi.waitFor(() =>
    expect(focus).toHaveBeenCalledWith(expect.any(HTMLButtonElement), "focus"),
  );
  expect(onReported).not.toHaveBeenCalled();
  expect(document.querySelector("[role=dialog]")).toBeNull();
  await press("Submit result");
  await press("Confirm 0–0–2");
  expect(report).toHaveBeenCalledTimes(2);
  expect(onReported).toHaveBeenCalledOnce();
});

test("a new match discards review and 0–0–1 has its own confirmation", async () => {
  await press(intentional);
  await render(false, {
    ...action,
    matchId: "new" as CurrentMatchAction["matchId"],
  });
  expect(document.querySelector("[role=dialog]")).toBeNull();
  await press(intentional);
  await press("No, we played");
  await press("Submit result");
  expect(report).not.toHaveBeenCalled();
  await press("Confirm 0–0–1");
  expect(report).toHaveBeenCalledExactlyOnceWith({
    matchId: "new",
    myGameWins: 0,
    opponentGameWins: 0,
    gameDraws: 1,
  });
});

test.each([0, 2])(
  "the accessible hold alternative submits 2–1–%i after passing through 1–1",
  async (gameDraws) => {
    await press("Increase Game wins for You");
    await press("Increase Game wins for Lee");
    expect(document.body.textContent).toContain("1–1–1");
    if (gameDraws === 2) await press("Increase Games drawn");
    await press("Increase Game wins for You");
    expect(document.body.textContent).toContain(`2–1–${gameDraws}`);
    await press("Hold to submit result");
    expect(report).not.toHaveBeenCalled();
    const armed = document.querySelector(
      'button[aria-label="Hold to submit result"]',
    );
    expect(armed?.textContent).toBe("Double tap again to confirm");
    await press("Double tap again to confirm");
    expect(report).toHaveBeenCalledExactlyOnceWith({
      matchId: "match",
      myGameWins: 2,
      opponentGameWins: 1,
      gameDraws,
    });
  },
);

test("resizing with a long opponent name keeps the score but disarms the hold", async () => {
  const opponentName = "Alexandria Silverwood Montgomery de la Cruz";
  const match = { ...action, opponentName };
  await render(false, match);
  await press("Increase Game wins for " + opponentName);
  await press("Hold to submit result");
  expect(document.body.textContent).toContain("Double tap again to confirm");
  dimensions.fontScale = 2;
  await render(false, match);
  expect(document.body.textContent).toContain(
    "0–1–0 · " + opponentName + " wins",
  );
  expect(document.body.textContent).not.toContain(
    "Double tap again to confirm",
  );
  await press("Hold to submit result");
  expect(report).not.toHaveBeenCalled();
});
