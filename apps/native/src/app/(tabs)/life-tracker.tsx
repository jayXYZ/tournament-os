import { useKeepAwake } from "expo-keep-awake";
import { useIsFocused } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useEffect, useState } from "react";
import {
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

import { LifeTrackerSettings } from "@/components/life-tracker-settings";
import { ActiveEventTimer, EventTimer } from "@/components/life-tracker-timer";
import { RetryBoundary } from "@/components/player/controls";
import { changeLife, useLifeTotals, type LifeTotals } from "@/lib/life-totals";
import { palette } from "@/lib/palette";
import { useTabTournament } from "@/lib/tab-tournament";
import { useNumeralFont } from "@/lib/typography";

export default function LifeTrackerScreen() {
  const code = useTabTournament();
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const { totals, saved, resetCount } = useLifeTotals();
  const [settings, setSettings] = useState<keyof LifeTotals | null>(null);
  if (!focused && settings) setSettings(null);

  return (
    <GestureHandlerRootView style={styles.screen}>
      {focused && <KeepAwake />}
      <View
        style={styles.screen}
        accessibilityElementsHidden={settings !== null}
        importantForAccessibility={settings ? "no-hide-descendants" : "auto"}
      >
        <LifePanel
          key={`top-${resetCount}`}
          side="top"
          inset={insets.top}
          total={totals.top}
          onSettings={() => setSettings("top")}
        />
        <LifePanel
          key={`bottom-${resetCount}`}
          side="bottom"
          inset={insets.bottom}
          total={totals.bottom}
          onSettings={() => setSettings("bottom")}
        />
        <View pointerEvents="box-none" style={styles.status}>
          {focused && (
            <RetryBoundary hideFallback key={code}>
              {code ? <EventTimer codes={[code]} /> : <ActiveEventTimer />}
            </RetryBoundary>
          )}
          {!saved && (
            <Text style={styles.warning} accessibilityRole="alert">
              Couldn’t save totals on this device.
            </Text>
          )}
        </View>
      </View>
      {focused && settings && (
        <LifeTrackerSettings
          side={settings}
          inset={insets[settings]}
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

function LifePanel({
  side,
  total,
  inset,
  onSettings,
}: {
  side: keyof LifeTotals;
  total: number;
  inset: number;
  onSettings: () => void;
}) {
  const numeral = useNumeralFont();
  const { width, height } = useWindowDimensions();
  const fontSize = Math.min(width * 0.4, height * 0.21);
  const [baseline, setBaseline] = useState(total);
  const delta = total - baseline;
  useEffect(() => {
    if (!delta) return;
    const timeout = setTimeout(() => setBaseline(total), 2000);
    return () => clearTimeout(timeout);
  }, [total, delta]);

  return (
    <View style={[styles.panel, styles[side]]}>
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
        {delta !== 0 && (
          <Text style={styles.delta} allowFontScaling={false}>
            {delta > 0 ? "+" : ""}
            {delta}
          </Text>
        )}
      </View>
      {/* Either player can tap while the other still has a finger down. */}
      {([-1, 1] as const).map((amount) => (
        <RectButton
          key={amount}
          exclusive={false}
          accessible={false}
          onPress={() => changeLife(side, amount)}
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
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          side === "top" ? "Player 2 settings" : "Player 1 settings"
        }
        onPress={onSettings}
        style={({ pressed }) => [styles.gear, pressed && styles.pressed]}
      >
        <SymbolView
          name={{ ios: "gearshape.fill", android: "settings" }}
          size={23}
          tintColor={palette.foreground}
          fallback={<Text style={styles.gearFallback}>⚙</Text>}
        />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: palette.background },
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
  delta: {
    position: "absolute",
    bottom: "6%",
    fontSize: 26,
    fontWeight: "600",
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
