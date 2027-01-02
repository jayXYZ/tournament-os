import { usePlayerConnection } from "@/lib/player-connection";
import { useKeepAwake } from "expo-keep-awake";
import { useIsFocused } from "expo-router";
import { ControlSymbol } from "@/components/control-symbol";
import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import {
  Animated,
  BackHandler,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import {
  GestureHandlerRootView,
  RectButton,
} from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { LifeHistory } from "@/components/life-history";
import { LifeTrackerSettings } from "@/components/life-tracker-settings";
import { LifeTrackerStart } from "@/components/life-tracker-start";
import { ActiveEventTimer, EventTimer } from "@/components/life-tracker-timer";
import { RetryBoundary } from "@/components/player/controls";
import {
  groupWindow,
  inProgress,
  ledger,
  remainingWindow,
  type LifeChange,
  type LifeGame,
  type Side,
} from "@/lib/life-history";
import { changeLife, resetLife, useLifeTotals } from "@/lib/life-totals";
import { palette } from "@/lib/palette";
import { useTabTournament } from "@/lib/tab-tournament";
import { TrackerMenuContext } from "@/lib/tracker-menu";
import { useNumeralFont } from "@/lib/typography";

export default function LifeTrackerScreen() {
  // Consume a linked event here, even if the player never starts counting.
  const code = useTabTournament();
  const { current, saved, resetCount } = useLifeTotals();
  const { playing, play } = useContext(TrackerMenuContext);
  // Give each visit its own choice. One whose fade was interrupted may be
  // left partly transparent.
  const [choice, setChoice] = useState({ playing, visit: 0, shown: !playing });
  if (choice.playing !== playing)
    setChoice({
      playing,
      visit: playing ? choice.visit : choice.visit + 1,
      shown: true,
    });
  const clear = useCallback(
    () => setChoice((last) => ({ ...last, shown: false })),
    [],
  );

  function startNew() {
    // Ignore a second finger on New game after Continue.
    if (playing) return;
    resetLife();
    play();
  }

  return (
    <View style={styles.screen}>
      <Tracker key={resetCount} code={code} current={current} saved={saved} />
      {choice.shown && (
        <LifeTrackerStart
          key={`choice-${choice.visit}`}
          leaving={playing}
          resumable={inProgress(current)}
          onContinue={play}
          onNewGame={startNew}
          onGone={clear}
        />
      )}
    </View>
  );
}

function Tracker({
  code,
  current,
  saved,
}: {
  code?: string;
  current: LifeGame;
  saved: boolean;
}) {
  const { live, scope } = usePlayerConnection();
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const totals = useMemo(() => ledger(current).at(-1)!.totals, [current]);
  const [histories, setHistories] = useState<Side[]>([]);
  if (!focused && histories.length) setHistories([]);
  const {
    side: settings,
    select: setSettings,
    playing,
    bottomInset,
  } = useContext(TrackerMenuContext);
  // iOS counts its tab bar in this screen's bottom inset. Leave the bar out
  // so the total stays put as the bar comes and goes.
  const edges = { top: insets.top, bottom: bottomInset };

  // Android Back dismisses the most recently opened ledger first.
  useEffect(() => {
    if (Platform.OS !== "android" || settings || !histories.length) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      setHistories((open) => open.slice(0, -1));
      return true;
    });
    return () => back.remove();
  }, [settings, histories.length]);

  function openHistory(side: Side) {
    setSettings(null);
    setHistories((open) => [...open, side]);
  }

  const covered = !playing || settings !== null;
  return (
    <GestureHandlerRootView style={styles.screen}>
      {focused && playing && <KeepAwake />}
      <View
        style={[styles.screen, covered && styles.inactive]}
        accessibilityElementsHidden={covered}
        importantForAccessibility={covered ? "no-hide-descendants" : "auto"}
      >
        {(["top", "bottom"] as const).map((side) => (
          <View key={side} style={[styles.half, styles[side]]}>
            {histories.includes(side) ? (
              <LifeHistory
                side={side}
                inset={edges[side]}
                onClose={() =>
                  setHistories((open) => open.filter((s) => s !== side))
                }
              />
            ) : (
              <LifePanel
                side={side}
                inset={edges[side]}
                total={totals[side]}
                change={current.changes.findLast(
                  (entry) => entry.side === side,
                )}
                onSettings={setSettings}
              />
            )}
          </View>
        ))}
        {playing && (
          <View pointerEvents="box-none" style={styles.status}>
            {focused && live && (
              <RetryBoundary hideFallback key={scope + ":" + code}>
                {code ? <EventTimer codes={[code]} /> : <ActiveEventTimer />}
              </RetryBoundary>
            )}
            {!saved && (
              <Text style={styles.warning} accessibilityRole="alert">
                Couldn’t save totals on this device.
              </Text>
            )}
          </View>
        )}
      </View>
      {focused && settings && (
        <LifeTrackerSettings
          side={settings}
          inset={insets[settings]}
          onHistory={() => openHistory(settings)}
          onClose={() => setSettings(null)}
        />
      )}
    </GestureHandlerRootView>
  );
}

function KeepAwake() {
  useKeepAwake();
  return null;
}

function FadingDelta({ change }: { change: LifeChange }) {
  const [opacity] = useState(
    () => new Animated.Value(remainingWindow(change) / groupWindow),
  );
  const [expired, setExpired] = useState<LifeChange | undefined>(() =>
    remainingWindow(change) ? undefined : change,
  );

  useLayoutEffect(() => {
    const remaining = remainingWindow(change);
    if (!remaining) return;
    opacity.setValue(remaining / groupWindow);
    const fade = Animated.timing(opacity, {
      toValue: 0,
      duration: remaining,
      easing: Easing.linear,
      useNativeDriver: true,
      isInteraction: false,
    });
    fade.start();
    const timeout = setTimeout(() => setExpired(change), remaining);
    return () => {
      clearTimeout(timeout);
      fade.stop();
    };
  }, [change, opacity]);

  if (change === expired) return null;
  return (
    <Animated.View style={[styles.deltaPill, { opacity }]}>
      <Text style={styles.delta} allowFontScaling={false}>
        {change.delta > 0 ? "+" : ""}
        {change.delta}
      </Text>
    </Animated.View>
  );
}

// A tap changes one player's props. The other half keeps its last render.
const LifePanel = memo(function LifePanel({
  side,
  total,
  change,
  inset,
  onSettings,
}: {
  side: Side;
  total: number;
  change?: LifeChange;
  inset: number;
  onSettings: (side: Side) => void;
}) {
  const numeral = useNumeralFont();
  const { width, height } = useWindowDimensions();
  const fontSize = Math.min(width * 0.4, height * 0.21);

  return (
    <View style={styles.panel}>
      {/* Either player can tap while the other still has a finger down. */}
      {([-1, 1] as const).map((amount) => (
        <RectButton
          key={amount}
          exclusive={false}
          accessible={false}
          onPress={(pointerInside) => {
            if (pointerInside) changeLife(side, amount);
          }}
          style={{ flex: 1 }}
        >
          {/* On iOS the native button and its wrapper both expose the
              same label. Give the tap area a single accessibility target. */}
          <View
            accessible
            accessibilityRole="button"
            accessibilityLabel={`${amount > 0 ? "Increase" : "Decrease"} ${side} life`}
            accessibilityValue={{ text: `${total} life` }}
            onAccessibilityTap={() => changeLife(side, amount)}
            accessibilityActions={[{ name: "activate" }]}
            onAccessibilityAction={({ nativeEvent }) => {
              if (nativeEvent.actionName === "activate")
                changeLife(side, amount);
            }}
            style={[
              styles.target,
              { paddingBottom: inset },
              amount > 0 && styles.plus,
            ]}
          >
            <Text style={styles.sign} allowFontScaling={false}>
              {amount > 0 ? "+" : "−"}
            </Text>
          </View>
        </RectButton>
      ))}
      <View
        style={[styles.readout, { marginBottom: inset }]}
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Text
          adjustsFontSizeToFit
          allowFontScaling={false}
          numberOfLines={1}
          style={[styles.total, numeral, { fontSize }]}
        >
          {total}
        </Text>
        {change && change.delta !== 0 && <FadingDelta change={change} />}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          side === "top" ? "Player 2 settings" : "Player 1 settings"
        }
        onPress={() => onSettings(side)}
        style={({ pressed }) => [styles.gear, pressed && styles.pressed]}
      >
        <ControlSymbol
          name={{ ios: "gearshape.fill", android: "settings" }}
          size={23}
          tintColor={palette.foreground}
          fallback={<Text style={styles.gearFallback}>⚙</Text>}
        />
      </Pressable>
    </View>
  );
});

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: palette.background },
  inactive: { pointerEvents: "none" },
  half: { flex: 1, overflow: "hidden" },
  panel: { flex: 1, flexDirection: "row" },
  top: {
    backgroundColor: palette.lifeTopBackground,
    transform: [{ rotate: "180deg" }],
  },
  bottom: { backgroundColor: palette.lifeBottomBackground },
  readout: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
  },
  total: {
    color: palette.foreground,
    textAlign: "center",
    width: "64%",
    fontVariant: ["tabular-nums"],
    includeFontPadding: false,
  },
  deltaPill: {
    position: "absolute",
    top: 22,
    minWidth: 68,
    minHeight: 42,
    paddingHorizontal: 16,
    borderRadius: 24,
    backgroundColor: "rgba(0,0,0,0.56)",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: palette.border,
    alignItems: "center",
    justifyContent: "center",
  },
  delta: {
    fontSize: 24,
    fontWeight: "700",
    includeFontPadding: false,
    fontVariant: ["tabular-nums"],
    color: palette.foreground,
  },
  target: {
    flex: 1,
    justifyContent: "center",
    alignItems: "flex-start",
    paddingHorizontal: "7%",
  },
  plus: { alignItems: "flex-end" },
  sign: { color: palette.foreground, opacity: 0.8, fontSize: 42 },
  gear: {
    position: "absolute",
    top: 12,
    right: 12,
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: "rgba(0,0,0,0.22)",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: palette.border,
    alignItems: "center",
    justifyContent: "center",
  },
  gearFallback: { fontSize: 23, color: palette.foreground },
  pressed: { backgroundColor: "rgba(0,0,0,0.4)" },
  status: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 64,
    gap: 4,
  },
  warning: {
    backgroundColor: palette.background,
    borderRadius: 10,
    padding: 8,
    textAlign: "center",
    color: palette.destructive,
  },
});
