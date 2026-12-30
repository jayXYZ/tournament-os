import type { Id } from "@paper-pairings/backend/convex/_generated/dataModel";
import {
  describeResultPreview,
  mutationErrorMessage,
  useReportResult,
  useControlledScoreEntry,
  type ScoreDraft,
  type CurrentMatchAction,
} from "@paper-pairings/core";
import {
  MAX_GAME_DRAWS,
  maxGameWinsGiven,
} from "@paper-pairings/shared/match-structure";
import type { ComponentRef, Ref, ReactNode } from "react";
import { Fragment, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Modal,
  Platform,
  ScrollView,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";

import { Button } from "@/components/button";
import { HoldButton } from "@/components/hold-button";
import { useNumeralFont } from "@/lib/typography";
import { contentWidth } from "@/lib/content-width";
import { palette } from "@/lib/palette";

// The route owns this state above the match subscription's retry boundary.
// Only an authoritative change of match or structure invalidates an entry.
export function scoreKey(action: CurrentMatchAction) {
  return `${action.matchId}:${action.bestOf}:${action.allowDraws}`;
}

function emptyScore(key: string) {
  return {
    key,
    draft: { first: 0, second: 0, draws: null, played: false } as ScoreDraft,
    busy: false,
    errorMessage: "",
  };
}

export function useScoreEntry() {
  return useState<ReturnType<typeof emptyScore> | null>(null);
}

export function ReportResultScoreboard({
  action,
  entry: routeEntry,
  visible,
  tournamentId,
  registrationId,
  label,
  title,
  subtitle,
  opponentAction,
  body,
  onReported,
}: {
  tournamentId: Id<"tournaments">;
  registrationId: Id<"tournamentRegistrations">;
  visible: boolean;
  action: CurrentMatchAction;
  entry: ReturnType<typeof useScoreEntry>;
  /** The presenter's card eyebrow, e.g. "Round 2" or "Round 2 · Final round". */
  label: string;
  /** The presenter's card title, e.g. "Table 4". */
  title: string;
  /** The presenter's card subtitle, e.g. "vs Alice". */
  subtitle: string | null;
  opponentAction?: ReactNode;
  /** The presenter's card body: what to do before reporting. */
  body: string | null;
  onReported?: () => void;
}) {
  const { fontScale } = useWindowDimensions();
  const { matchId, bestOf, allowDraws, opponentName } = action;
  const reportResult = useReportResult({ tournamentId, registrationId });
  const [saved, setScore] = routeEntry;
  const key = scoreKey(action);
  const score = saved?.key === key ? saved : emptyScore(key);
  const { busy, errorMessage } = score;
  const entry = useControlledScoreEntry(
    bestOf,
    allowDraws,
    score.draft,
    (change) => {
      setScore((active) => {
        const latest = active?.key === key ? active : score;
        if (latest.busy) return latest;
        const draft = { ...latest.draft, ...change };
        if (draft.first > maxGameWinsGiven(bestOf, draft.second)) return latest;
        return { ...latest, draft, errorMessage: "" };
      });
    },
  );
  const {
    first: myGameWins,
    second: opponentGameWins,
    gameDraws,
  } = entry.score;
  const numeralFont = useNumeralFont();
  const myMaxGameWins = maxGameWinsGiven(bestOf, opponentGameWins);
  const opponentMaxGameWins = maxGameWinsGiven(bestOf, myGameWins);
  const drawSubmit = useRef<ComponentRef<typeof View>>(null);
  const drawCount = useRef<ComponentRef<typeof View>>(null);
  const awaitingIOSDismissal = useRef(false);
  const focusAfterClose = useRef<"draws" | "submit" | null>(null);

  function restoreFocus() {
    const target = focusAfterClose.current;
    focusAfterClose.current = null;
    if (!target) return;
    requestAnimationFrame(() => {
      const control =
        target === "draws" ? drawCount.current : drawSubmit.current;
      if (control) AccessibilityInfo.sendAccessibilityEvent(control, "focus");
    });
  }

  function dismiss() {
    focusAfterClose.current = "submit";
    entry.dismiss();
    // iOS keeps the modal mounted until its native dismissal finishes.
    if (!awaitingIOSDismissal.current) restoreFocus();
  }

  async function submit() {
    if (!visible || busy || entry.error) return;
    const attempt = { ...score, busy: true, errorMessage: "" };
    setScore((active) => (active?.busy ? active : attempt));
    try {
      await reportResult({ matchId, myGameWins, opponentGameWins, gameDraws });
      onReported?.();
    } catch (error) {
      if (myGameWins === opponentGameWins) {
        focusAfterClose.current = "submit";
        if (!awaitingIOSDismissal.current) restoreFocus();
      }
      const message = mutationErrorMessage(
        error,
        "Could not report the result.",
      );
      setScore((active) =>
        active === attempt ? { ...score, errorMessage: message } : active,
      );
      if (myGameWins !== opponentGameWins) throw error;
    }
  }

  // The leading side stays foreground; the trailing side drops to muted so
  // the result reads before the preview line does.
  const myTone: NumeralTone =
    myGameWins < opponentGameWins ? "trailing" : "leading";
  const opponentTone: NumeralTone =
    opponentGameWins < myGameWins ? "trailing" : "leading";
  const preview =
    entry.error ??
    describeResultPreview(
      myGameWins,
      opponentGameWins,
      gameDraws,
      opponentName,
    );

  return (
    // Dynamic Type can redraw into stale line boxes. On either platform,
    // refresh the controls and disarm any hold. Keep the opponent reader and
    // draw dialog mounted.
    <View style={styles.root}>
      {/* Round over table, stacked and centred: the step header from the
          design with the round taking the place of the best-of line. */}
      <View style={styles.stepHeader}>
        <Fragment key={fontScale}>
          <Text style={styles.label}>{label}</Text>
          <Text style={styles.title}>{title}</Text>
          {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
        </Fragment>
        {opponentAction}
        {body ? (
          <Text key={`body-${fontScale}`} style={styles.body}>
            {body}
          </Text>
        ) : null}
      </View>

      <View key={`scores-${fontScale}`} style={styles.scoreboard}>
        <View style={styles.scores}>
          {/* Each adjustable control already announces the full name. */}
          <View {...hiddenFromReader} style={styles.labels}>
            <Text style={styles.columnLabel} numberOfLines={1}>
              You
            </Text>
            <Text style={styles.columnLabel} numberOfLines={1}>
              {opponentName}
            </Text>
          </View>
          <View style={styles.columns}>
            <ScoreColumn
              label="You"
              value={myGameWins}
              max={myMaxGameWins}
              tone={myTone}
              disabled={!visible || busy}
              onChange={entry.setFirst}
            />
            <View style={styles.divider}>
              <Text allowFontScaling={false} style={[styles.dash, numeralFont]}>
                –
              </Text>
            </View>
            <ScoreColumn
              label={opponentName}
              value={opponentGameWins}
              max={opponentMaxGameWins}
              tone={opponentTone}
              disabled={!visible || busy}
              onChange={entry.setSecond}
            />
          </View>
        </View>
        {!entry.intentional && (
          <DrawsStepper
            ref={drawCount}
            value={gameDraws}
            disabled={!visible || busy}
            onChange={entry.setDraws}
          />
        )}
        {entry.suggestion && (
          <Text accessibilityLiveRegion="polite" style={styles.body}>
            {entry.suggestion}
          </Text>
        )}
        {entry.canChooseIntentional && (
          <Pressable
            accessibilityRole="button"
            disabled={!visible || busy}
            accessibilityState={{ disabled: !visible || busy }}
            onPress={() => {
              entry.chooseIntentional();
              focusAfterClose.current = "submit";
              restoreFocus();
            }}
            style={({ pressed }) => [
              styles.drawsPrompt,
              pressed && styles.pressedTint,
            ]}
          >
            <Text style={styles.drawsPromptText}>Use intentional draw</Text>
          </Pressable>
        )}
      </View>

      <View key={`footer-${fontScale}`} style={styles.footer}>
        <Text
          accessibilityLiveRegion="polite"
          style={[styles.preview, entry.error !== null && styles.previewMuted]}
        >
          {preview}
        </Text>
        {busy && (
          <Text accessibilityLiveRegion="polite" style={styles.body}>
            Waiting for the latest result…
          </Text>
        )}
        {!!errorMessage && (
          <Text
            accessibilityRole="alert"
            style={{ color: palette.destructive }}
          >
            {errorMessage}
          </Text>
        )}
        {myGameWins === opponentGameWins ? (
          <Button
            ref={drawSubmit}
            label={entry.submitLabel ?? "Submit result"}
            busy={busy}
            disabled={!visible || entry.error !== null}
            onPress={() => entry.request(submit)}
            onLongPress={() => entry.request(submit)}
          />
        ) : (
          <HoldButton
            key={entry.scoreline}
            label="Hold to submit result"
            accessibilityDescription={preview}
            disabled={!visible || busy || entry.error !== null}
            onConfirm={submit}
          />
        )}
      </View>
      <Modal
        transparent
        visible={visible && entry.confirmation !== null}
        onRequestClose={dismiss}
        onShow={() => {
          awaitingIOSDismissal.current = Platform.OS === "ios";
        }}
        onDismiss={() => {
          awaitingIOSDismissal.current = false;
          restoreFocus();
        }}
      >
        {entry.confirmation && (
          <ScrollView contentContainerStyle={styles.backdrop}>
            <View
              style={styles.dialog}
              accessibilityViewIsModal
              onAccessibilityEscape={dismiss}
            >
              <Text accessibilityRole="header" style={styles.title}>
                {entry.confirmation.title}
              </Text>
              <Text style={styles.body}>{entry.confirmation.description}</Text>
              <Button
                label={`Confirm ${entry.scoreline}`}
                onPress={() => entry.confirm(submit)}
              />
              {entry.intentional && (
                <Button
                  variant="outline"
                  label="No, we played"
                  onPress={() => {
                    focusAfterClose.current = "draws";
                    entry.declineIntentional();
                    if (!awaitingIOSDismissal.current) restoreFocus();
                  }}
                />
              )}
              <Button
                variant="outline"
                label="Back to editing"
                onPress={dismiss}
              />
            </View>
          </ScrollView>
        )}
      </Modal>
    </View>
  );
}

type NumeralTone = "leading" | "trailing";

// One player's count. The +/− glyphs are signposts, not buttons: the tap
// targets are the invisible upper and lower halves of the whole numeral
// block, so a thumb never has to find a 32px control.
//
// To a screen reader the block is one adjustable control (a stepper), not
// two unlabelled halves plus loose glyphs: swipe up/down (VoiceOver) or the
// adjust actions (TalkBack) step the count, and the value is announced after
// each step. The halves still take direct touches.
function ScoreColumn({
  label,
  value,
  max,
  tone,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  max: number;
  tone: NumeralTone;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  const canIncrement = !disabled && value < max;
  const canDecrement = !disabled && value > 0;
  const numeralFont = useNumeralFont();
  // Which half is under a finger right now: its glyph brightens so the
  // signpost answers the touch, not just the count.
  const [held, setHeld] = useState<Half | null>(null);
  // Press tints, one per half. Lazy state rather than refs: they are read
  // during render (the opacity bindings), which the refs lint forbids for
  // ref contents.
  const [upperTint] = useState(() => new Animated.Value(0));
  const [lowerTint] = useState(() => new Animated.Value(0));
  const increment = () => {
    if (canIncrement) onChange(value + 1);
  };
  const decrement = () => {
    if (canDecrement) onChange(value - 1);
  };
  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={`Game wins for ${label}`}
      accessibilityValue={{ min: 0, max, now: value, text: String(value) }}
      accessibilityState={{ disabled }}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={(event) => {
        const { actionName } = event.nativeEvent;
        if (actionName === "increment") increment();
        else if (actionName === "decrement") decrement();
      }}
      // `accessible` folds the glyphs, numeral and hit areas into this one
      // element, so there is a single focus stop per player and nothing
      // stray to swipe to; the children opt out explicitly as well below.
      style={styles.stepper}
    >
      {/* Painted first so they sit behind the glyphs and the numeral;
            absolute children stack in source order. The hit areas below
            stay transparent and only route touches. */}
      <Animated.View
        pointerEvents="none"
        style={[styles.tint, styles.upperHalf, { opacity: upperTint }]}
      />
      <Animated.View
        pointerEvents="none"
        style={[styles.tint, styles.lowerHalf, { opacity: lowerTint }]}
      />
      <Text
        {...hiddenFromReader}
        allowFontScaling={false}
        style={[
          styles.glyph,
          numeralFont,
          !canIncrement && styles.glyphDisabled,
          held === "upper" && styles.glyphHeld,
        ]}
      >
        +
      </Text>
      <Text
        {...hiddenFromReader}
        allowFontScaling={false}
        style={[
          styles.numeral,
          numeralFont,
          tone === "trailing" && styles.numeralTrailing,
        ]}
      >
        {value}
      </Text>
      <Text
        {...hiddenFromReader}
        allowFontScaling={false}
        style={[
          styles.glyph,
          numeralFont,
          !canDecrement && styles.glyphDisabled,
          held === "lower" && styles.glyphHeld,
        ]}
      >
        −
      </Text>
      <HitArea
        half="upper"
        tint={upperTint}
        disabled={!canIncrement}
        onPress={increment}
        onHeldChange={(isHeld) => setHeld(isHeld ? "upper" : null)}
      />
      <HitArea
        half="lower"
        tint={lowerTint}
        disabled={!canDecrement}
        onPress={decrement}
        onHeldChange={(isHeld) => setHeld(isHeld ? "lower" : null)}
      />
    </View>
  );
}

type Half = "upper" | "lower";

// Props for the pieces inside an adjustable stepper that must not surface
// as their own accessibility elements (the parent speaks for them).
const hiddenFromReader = {
  accessible: false,
  accessibilityElementsHidden: true,
  importantForAccessibility: "no-hide-descendants",
} as const;

// One invisible half of the numeral block. With no button chrome, the tint
// is the only thing that tells a thumb where it landed, so it appears the
// instant the touch starts and lingers through a short fade after release —
// a quick tap would otherwise show it for a frame or two at most. The tint
// layer itself is rendered by the column, behind the text; this only drives
// its opacity. It is touch-only: the column's adjustable role is the
// screen-reader path.
function HitArea({
  half,
  tint,
  disabled,
  onPress,
  onHeldChange,
}: {
  half: Half;
  tint: Animated.Value;
  disabled: boolean;
  onPress: () => void;
  onHeldChange: (held: boolean) => void;
}) {
  return (
    <Pressable
      {...hiddenFromReader}
      disabled={disabled}
      onPress={onPress}
      onPressIn={() => {
        tint.stopAnimation();
        tint.setValue(1);
        onHeldChange(true);
      }}
      onPressOut={() => {
        onHeldChange(false);
        Animated.timing(tint, {
          toValue: 0,
          duration: 220,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }).start();
      }}
      style={[
        styles.hitArea,
        half === "upper" ? styles.upperHalf : styles.lowerHalf,
      ]}
    />
  );
}

function DrawsStepper({
  ref,
  value,
  disabled,
  onChange,
}: {
  ref?: Ref<ComponentRef<typeof View>>;
  value: number;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  const canIncrement = !disabled && value < MAX_GAME_DRAWS;
  const canDecrement = !disabled && value > 0;
  const increment = () => {
    if (canIncrement) onChange(value + 1);
  };
  const decrement = () => {
    if (canDecrement) onChange(value - 1);
  };
  // One adjustable control to a screen reader, like the score columns.
  return (
    <View
      ref={ref}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel="Games drawn"
      accessibilityValue={{
        min: 0,
        max: MAX_GAME_DRAWS,
        now: value,
        text: String(value),
      }}
      accessibilityState={{ disabled }}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={(event) => {
        const { actionName } = event.nativeEvent;
        if (actionName === "increment") increment();
        else if (actionName === "decrement") decrement();
      }}
      style={styles.drawsRow}
    >
      <Text {...hiddenFromReader} style={styles.drawsLabel}>
        Games drawn
      </Text>
      <View style={styles.drawsControls}>
        <StepButton glyph="−" disabled={!canDecrement} onPress={decrement} />
        <Text {...hiddenFromReader} style={styles.drawsValue}>
          {value}
        </Text>
        <StepButton glyph="+" disabled={!canIncrement} onPress={increment} />
      </View>
    </View>
  );
}

function StepButton({
  glyph,
  disabled,
  onPress,
}: {
  glyph: string;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      {...hiddenFromReader}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.stepButton,
        disabled && styles.stepButtonDisabled,
        pressed && styles.pressedTint,
      ]}
    >
      <Text allowFontScaling={false} style={styles.stepButtonGlyph}>
        {glyph}
      </Text>
    </Pressable>
  );
}

// Like Life Tracker, keep the oversized digits and signs at display size.
// The names, adjustable values and result preview remain available at full scale.
// Fixed line boxes so the layout is predictable without measuring. Every
// Geist line height here is above the font's natural height: below it, iOS
// clamps the line and crops the ascent upward (the digit rides into the "+"
// row and its visual centre drifts above the block's), while at or above it
// both platforms centre the glyph in the box. The stack is kept symmetric —
// glyph, numeral, glyph, with the numeral overlapping both rows equally — so
// the block's midpoint, where the two touch halves meet, is the digit's.
const DIVIDER_WIDTH = 48;
const GLYPH_SIZE = 36;
const GLYPH_HEIGHT = 40;
const NUMERAL_SIZE = 128;
const NUMERAL_HEIGHT = 152;
// How far the numeral's line box reaches into the glyph rows above and
// below, tucking the signposts against the digit without overlapping it.
const NUMERAL_OVERLAP = 16;
const DASH_SIZE = 80;
const DASH_HEIGHT = 96;
// An en dash sits at x-height, a little under the centre of its line box,
// where the digits' cap height lands; nudge it up to meet them.
const DASH_OPTICAL_NUDGE = 6;
const styles = StyleSheet.create({
  root: { gap: 24 },
  backdrop: {
    flexGrow: 1,
    justifyContent: "center",
    padding: 20,
    backgroundColor: "rgba(0,0,0,0.65)",
  },
  dialog: {
    ...contentWidth,
    gap: 16,
    padding: 20,
    backgroundColor: palette.card,
    borderRadius: 14,
  },
  stepHeader: { alignItems: "center", gap: 2 },
  label: {
    color: palette.mutedForeground,
    fontSize: 13,
    fontWeight: "600",
    lineHeight: 18,
    textAlign: "center",
  },
  title: {
    color: palette.foreground,
    fontSize: 18,
    fontWeight: "600",
    lineHeight: 28,
    textAlign: "center",
  },
  subtitle: {
    color: palette.foreground,
    fontSize: 15,
    lineHeight: 22,
    textAlign: "center",
  },
  body: {
    color: palette.mutedForeground,
    fontSize: 14,
    lineHeight: 20,
    textAlign: "center",
    marginTop: 6,
  },
  scoreboard: { gap: 12 },
  scores: { gap: 8 },
  labels: { flexDirection: "row", gap: DIVIDER_WIDTH },
  columns: { flexDirection: "row", alignItems: "center" },
  columnLabel: {
    color: palette.foreground,
    fontSize: 14,
    fontWeight: "500",
    flex: 1,
    textAlign: "center",
    lineHeight: 20,
  },
  stepper: { flex: 1, alignItems: "center" },
  glyph: {
    fontSize: GLYPH_SIZE,
    lineHeight: GLYPH_HEIGHT,
    color: palette.mutedForeground,
    includeFontPadding: false,
    textAlign: "center",
  },
  glyphDisabled: { opacity: 0.4 },
  glyphHeld: { color: palette.foreground },
  numeral: {
    fontSize: NUMERAL_SIZE,
    lineHeight: NUMERAL_HEIGHT,
    color: palette.foreground,
    fontVariant: ["tabular-nums"],
    includeFontPadding: false,
    // Symmetric, so the digit stays centred between the two touch halves.
    marginVertical: -NUMERAL_OVERLAP,
  },
  numeralTrailing: { color: palette.mutedForeground },
  // Both the tint layers and the touch targets cover one half of the
  // stepper block; the tint is a real surface, the hit area stays clear.
  upperHalf: { top: 0 },
  lowerHalf: { bottom: 0 },
  tint: {
    position: "absolute",
    left: 0,
    right: 0,
    height: "50%",
    borderRadius: 12,
    // The web's `bg-accent` press state, which the dark palette shares with
    // `secondary`: a step up from the background, well under the text.
    backgroundColor: palette.secondary,
  },
  hitArea: {
    position: "absolute",
    left: 0,
    right: 0,
    height: "50%",
  },
  // Press feedback for the ordinary controls (draw prompt, draw steppers).
  pressedTint: { backgroundColor: palette.secondary },
  divider: {
    width: DIVIDER_WIDTH,
    transform: [{ translateY: -DASH_OPTICAL_NUDGE }],
    alignItems: "center",
  },
  dash: {
    fontSize: DASH_SIZE,
    lineHeight: DASH_HEIGHT,
    color: palette.mutedForeground,
    opacity: 0.4,
    includeFontPadding: false,
  },
  drawsPrompt: {
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
  },
  drawsPromptText: {
    textAlign: "center",
    color: palette.mutedForeground,
    fontSize: 14,
    lineHeight: 20,
    textDecorationLine: "underline",
  },
  drawsRow: {
    flexWrap: "wrap",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  drawsLabel: {
    color: palette.foreground,
    fontSize: 14,
    fontWeight: "500",
    flexShrink: 1,
  },
  drawsControls: { flexDirection: "row", alignItems: "center", gap: 8 },
  drawsValue: {
    color: palette.foreground,
    fontSize: 18,
    fontWeight: "600",
    minWidth: 28,
    textAlign: "center",
    fontVariant: ["tabular-nums"],
  },
  stepButton: {
    width: 48,
    height: 48,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: palette.border,
    alignItems: "center",
    justifyContent: "center",
  },
  stepButtonDisabled: { opacity: 0.4 },
  stepButtonGlyph: { color: palette.foreground, fontSize: 24, lineHeight: 30 },
  footer: { gap: 16 },
  preview: {
    color: palette.foreground,
    fontSize: 20,
    fontWeight: "600",
    lineHeight: 28,
    textAlign: "center",
  },
  previewMuted: { color: palette.mutedForeground, fontSize: 16 },
});
