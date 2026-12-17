import type { NavigationProp } from "expo-router/react-navigation";
import { useKeepAwake } from "expo-keep-awake";
import { useIsFocused, useNavigation, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import {
  Alert,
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

import { ActiveEventTimer, EventTimer } from "@/components/life-tracker-timer";
import { RetryBoundary } from "@/components/player/controls";
import {
  changeLife,
  resetLife,
  useLifeTotals,
  startingLife,
  type LifeTotals,
} from "@/lib/life-totals";
import { palette } from "@/lib/palette";
import { useTabTournament } from "@/lib/tab-tournament";
import { useNumeralFont } from "@/lib/typography";

export default function LifeTrackerScreen() {
  const code = useTabTournament();
  const router = useRouter();
  const navigation = useNavigation<NavigationProp<{ "(home)": undefined }>>();
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const { totals, saved, resetCount } = useLifeTotals();

  function reset() {
    Alert.alert(
      "Reset life totals?",
      `Both sides will start at ${startingLife} life.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Reset",
          style: "destructive",
          onPress: resetLife,
        },
      ],
    );
  }

  return (
    <GestureHandlerRootView style={styles.screen}>
      {focused && <KeepAwake />}
      <LifePanel
        key={`top-${resetCount}`}
        side="top"
        inset={insets.top}
        total={totals.top}
      />
      <View style={styles.toolbar}>
        <Pressable
          accessibilityRole="button"
          onPress={() =>
            router.canGoBack()
              ? router.back()
              : navigation.reset({ index: 0, routes: [{ name: "(home)" }] })
          }
          style={toolbarButton}
        >
          <Text style={styles.action}>Done</Text>
        </Pressable>
        {focused && (
          <RetryBoundary hideFallback key={code}>
            {code ? <EventTimer codes={[code]} /> : <ActiveEventTimer />}
          </RetryBoundary>
        )}
        <Pressable
          accessibilityRole="button"
          onPress={reset}
          style={toolbarButton}
        >
          <Text style={styles.action}>Reset</Text>
        </Pressable>
      </View>
      <LifePanel
        key={`bottom-${resetCount}`}
        side="bottom"
        inset={insets.bottom}
        total={totals.bottom}
      />
      {!saved && (
        <Text
          pointerEvents="none"
          style={styles.warning}
          accessibilityRole="alert"
        >
          Couldn’t save totals on this device.
        </Text>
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
}: {
  side: keyof LifeTotals;
  total: number;
  inset: number;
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
    </View>
  );
}

function toolbarButton({ pressed }: { pressed: boolean }) {
  return [styles.button, pressed && styles.pressed];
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
  pressed: { backgroundColor: palette.secondary },
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  button: {
    paddingHorizontal: 14,
    minHeight: 48,
    justifyContent: "center",
    borderRadius: 24,
  },
  action: { color: palette.foreground, fontSize: 16, fontWeight: "600" },
  warning: {
    position: "absolute",
    top: "50%",
    marginTop: 28,
    alignSelf: "center",
    backgroundColor: palette.background,
    padding: 8,
    textAlign: "center",
    color: palette.destructive,
  },
});
