import { usePlayerConnection } from "@/lib/player-connection";
import { useKeepAwake } from "expo-keep-awake";
import { useIsFocused } from "expo-router";
import { SymbolView } from "expo-symbols";
import {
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
  GestureDetector,
  GestureHandlerRootView,
  useTapGesture,
} from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { LifeHistory } from "@/components/life-history";
import { LifeTrackerSettings } from "@/components/life-tracker-settings";
import { ActiveEventTimer, EventTimer } from "@/components/life-tracker-timer";
import { RetryBoundary } from "@/components/player/controls";
import {
  groupWindow,
  ledger,
  remainingWindow,
  type LifeChange,
  type Side,
} from "@/lib/life-history";
import {
  playerName,
  usePersonalLife,
  useTableLife,
  type LifeSource,
} from "@/lib/life-source";
import { palette } from "@/lib/palette";
import { useTabTournament } from "@/lib/tab-tournament";
import type { TableMatch } from "@/lib/table-tracker";
import { TrackerMenuContext } from "@/lib/tracker-menu";
import { useNumeralFont } from "@/lib/typography";

export default function LifeTrackerScreen() {
  const personal = usePersonalLife();
  const table = useTableLife();
  const life = table ?? personal;
  return <Tracker key={life.id} life={life} />;
}

function Tracker({ life }: { life: LifeSource }) {
  const { current, saved, table } = life;
  const code = useTabTournament();
  const { live, scope } = usePlayerConnection();
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const totals = useMemo(() => ledger(current).at(-1)!.totals, [current]);
  const [histories, setHistories] = useState<Side[]>([]);
  if (!focused && histories.length) setHistories([]);
  const { side: settings, select: setSettings } =
    useContext(TrackerMenuContext);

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

  const covered = settings !== null;
  return (
    <GestureHandlerRootView style={styles.screen}>
      {focused && <KeepAwake />}
      <View
        style={[styles.screen, covered && styles.inactive]}
        accessibilityElementsHidden={covered}
        importantForAccessibility={covered ? "no-hide-descendants" : "auto"}
      >
        {(["top", "bottom"] as const).map((side) => (
          <View key={side} style={[styles.half, styles[side]]}>
            {histories.includes(side) ? (
              <LifeHistory
                life={life}
                side={side}
                inset={insets[side]}
                onClose={() =>
                  setHistories((open) => open.filter((s) => s !== side))
                }
              />
            ) : table && !table.match ? (
              <WaitingPanel
                side={side}
                inset={insets[side]}
                lost={table.status === "lost"}
                onSettings={() => setSettings(side)}
              />
            ) : (
              <LifePanel
                // A finger held down while the players swap or the match
                // changes must not count for someone else. Players typed in
                // have the same ids in every match.
                key={
                  table?.match &&
                  `${table.match.assignmentRevision}-${table.match[side].registrationId}`
                }
                side={side}
                inset={insets[side]}
                player={table?.match?.[side]}
                decided={table?.match?.decided}
                onChange={(amount) => life.changeLife(side, amount)}
                total={totals[side]}
                change={current.changes.findLast(
                  (entry) => entry.side === side,
                )}
                onSettings={() => setSettings(side)}
              />
            )}
          </View>
        ))}
        <View pointerEvents="box-none" style={styles.status}>
          {table && <TableStatus label={table.label} status={table.status} />}
          {focused && live && !table && (
            <RetryBoundary hideFallback key={scope + ":" + code}>
              {code ? <EventTimer codes={[code]} /> : <ActiveEventTimer />}
            </RetryBoundary>
          )}
          {!saved && (
            <View pointerEvents="none">
              <Text style={styles.warning} accessibilityRole="alert">
                Couldn’t save totals on this device.
              </Text>
            </View>
          )}
        </View>
      </View>
      {focused && settings && (
        <LifeTrackerSettings
          life={life}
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

const problems = {
  connecting: "Connecting. Life changes will be sent later.",
  offline: "Offline. Life changes will be sent later.",
  refused: "Sign in as a member of the organization to update the broadcast.",
  lost: "No longer connected",
};

type TableStatusValue = NonNullable<LifeSource["table"]>["status"];

function TableStatus({
  label,
  status,
}: {
  label: string;
  status: TableStatusValue;
}) {
  const problem = status === "live" ? null : problems[status];
  return (
    <View
      // It lies over the life buttons.
      pointerEvents="none"
      accessible
      accessibilityLiveRegion="polite"
      accessibilityLabel={[label, problem ?? "Connected"].join(". ")}
      style={styles.table}
    >
      <Text numberOfLines={1} style={styles.tableLabel}>
        {label}
      </Text>
      {problem && <Text style={styles.problem}>{problem}</Text>}
    </View>
  );
}

function WaitingPanel({
  side,
  inset,
  lost,
  onSettings,
}: {
  side: Side;
  inset: number;
  lost: boolean;
  onSettings: () => void;
}) {
  return (
    <View style={styles.panel}>
      <View style={[styles.waiting, { paddingBottom: inset }]}>
        <Text style={styles.waitingText}>
          {lost
            ? "Another device took over this table, or the broadcast was deleted. Disconnect in the menu to go back to your own game."
            : "Waiting for the next match"}
        </Text>
      </View>
      <SettingsButton side={side} onPress={onSettings} />
    </View>
  );
}

function SettingsButton({
  side,
  onPress,
}: {
  side: Side;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        side === "top" ? "Player 2 settings" : "Player 1 settings"
      }
      onPress={onPress}
      style={({ pressed }) => [styles.gear, pressed && styles.pressed]}
    >
      <SymbolView
        name={{ ios: "gearshape.fill", android: "settings" }}
        size={23}
        tintColor={palette.foreground}
        fallback={<Text style={styles.gearFallback}>⚙</Text>}
      />
    </Pressable>
  );
}

// Either player can tap while the other still has a finger down. This is a tap
// gesture because React Native and the gesture library's buttons both drop the
// second finger on Android.
function LifeButton({
  amount,
  label,
  total,
  inset,
  disabled,
  onChange,
}: {
  amount: 1 | -1;
  label: string;
  total: number;
  inset: number;
  disabled: boolean;
  onChange: (amount: 1 | -1) => void;
}) {
  const [pressed, setPressed] = useState(false);
  const change = () => onChange(amount);
  const tap = useTapGesture({
    disableReanimated: true,
    enabled: !disabled,
    // A slow press still counts. Sliding off the button cancels it.
    maxDuration: 60_000,
    onBegin: () => setPressed(true),
    onActivate: change,
    onFinalize: () => setPressed(false),
  });
  return (
    <GestureDetector gesture={tap}>
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityValue={{ text: `${total} life` }}
        accessibilityState={{ disabled }}
        onAccessibilityTap={change}
        accessibilityActions={[{ name: "activate" }]}
        onAccessibilityAction={({ nativeEvent }) => {
          if (nativeEvent.actionName === "activate") change();
        }}
        style={[
          styles.target,
          { paddingBottom: inset },
          amount > 0 && styles.plus,
          pressed && styles.targetPressed,
          disabled && styles.targetDisabled,
        ]}
      >
        <Text style={styles.sign} allowFontScaling={false}>
          {amount > 0 ? "+" : "−"}
        </Text>
      </View>
    </GestureDetector>
  );
}

function LifePanel({
  side,
  player,
  decided = false,
  total,
  change,
  inset,
  onChange,
  onSettings,
}: {
  side: Side;
  // Only for a broadcast.
  player?: TableMatch[Side];
  // The match has a winner, so its totals stay as they are.
  decided?: boolean;
  total: number;
  change?: LifeChange;
  inset: number;
  onChange: (amount: 1 | -1) => void;
  onSettings: () => void;
}) {
  const numeral = useNumeralFont();
  const { width, height } = useWindowDimensions();
  const fontSize = Math.min(width * 0.4, height * 0.21);

  return (
    <View style={styles.panel}>
      {([-1, 1] as const).map((amount) => (
        <LifeButton
          key={amount}
          amount={amount}
          label={`${amount > 0 ? "Increase" : "Decrease"} ${
            player ? `${playerName(player, side)}’s` : side
          } life`}
          total={total}
          inset={inset}
          disabled={decided}
          onChange={onChange}
        />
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
        {change && change.delta !== 0 && !change.correction && (
          <FadingDelta change={change} />
        )}
      </View>
      {player && (
        <View
          pointerEvents="none"
          style={[styles.player, { bottom: inset + 12 }]}
        >
          <Text numberOfLines={1} style={styles.playerName}>
            {playerName(player, side)}
          </Text>
          <Text style={styles.games}>
            {player.gamesWon} {player.gamesWon === 1 ? "win" : "wins"}
          </Text>
        </View>
      )}
      <SettingsButton side={side} onPress={onSettings} />
    </View>
  );
}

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
    // Of the whole width, since the gesture adds no layout of its own.
    paddingHorizontal: "3.5%",
  },
  plus: { alignItems: "flex-end" },
  targetPressed: { backgroundColor: "rgba(0,0,0,0.1)" },
  targetDisabled: { opacity: 0.4 },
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
  player: {
    position: "absolute",
    left: 16,
    right: 16,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "baseline",
    gap: 8,
  },
  playerName: {
    flexShrink: 1,
    color: palette.foreground,
    fontSize: 20,
    fontWeight: "600",
  },
  games: { color: palette.foreground, opacity: 0.8, fontSize: 16 },
  waiting: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 64,
  },
  waitingText: {
    color: palette.foreground,
    fontSize: 20,
    textAlign: "center",
    maxWidth: 440,
  },
  table: {
    backgroundColor: palette.background,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 6,
    maxWidth: 440,
  },
  tableLabel: {
    color: palette.foreground,
    fontSize: 15,
    fontWeight: "600",
    textAlign: "center",
  },
  problem: {
    color: palette.destructive,
    fontSize: 14,
    textAlign: "center",
  },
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
