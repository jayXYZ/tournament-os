import type { NavigationProp } from "expo-router/react-navigation";
import { useNavigation, useRouter } from "expo-router";
import { SymbolView, type SymbolViewProps } from "expo-symbols";
import { useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { resetLife, startingLife, type LifeTotals } from "@/lib/life-totals";
import { palette } from "@/lib/palette";

export function LifeTrackerSettings({
  side,
  inset,
  onClose,
}: {
  side: keyof LifeTotals;
  inset: number;
  onClose: () => void;
}) {
  const router = useRouter();
  const navigation = useNavigation<NavigationProp<{ "(home)": undefined }>>();
  const [confirming, setConfirming] = useState(false);

  const player = side === "top" ? "Player 2" : "Player 1";

  function confirmReset() {
    resetLife();
    onClose();
  }

  function returnToApp() {
    onClose();
    if (router.canGoBack()) router.back();
    else navigation.reset({ index: 0, routes: [{ name: "(home)" }] });
  }

  // A native alert would always face Player 1. Keep the entire interaction,
  // including the reset confirmation, in the opening player's orientation.
  return (
    <Modal
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View
        style={[styles.overlay, side === "top" && styles.rotated]}
        onAccessibilityEscape={onClose}
      >
        <Pressable
          accessible={false}
          style={StyleSheet.absoluteFill}
          onPress={onClose}
        />
        <View
          pointerEvents="box-none"
          style={[styles.anchor, { bottom: inset + 12 }]}
        >
          <View style={styles.menu} accessibilityViewIsModal>
            <ScrollView bounces={false}>
              <View style={styles.header}>
                <Text accessibilityRole="header" style={styles.title}>
                  {confirming ? "Reset life totals?" : player}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Close settings"
                  style={({ pressed }) => [
                    styles.close,
                    pressed && styles.pressed,
                  ]}
                  onPress={onClose}
                >
                  <SymbolView
                    name={{ ios: "xmark", android: "close" }}
                    size={17}
                    tintColor={palette.mutedForeground}
                    fallback={<Text style={styles.label}>×</Text>}
                  />
                </Pressable>
              </View>
              {confirming ? (
                <>
                  <Text style={styles.description}>
                    Both players will start at {startingLife} life.
                  </Text>
                  <MenuAction
                    label="Cancel"
                    onPress={() => setConfirming(false)}
                  />
                  <MenuAction
                    label="Reset both players"
                    danger
                    onPress={confirmReset}
                  />
                </>
              ) : (
                <>
                  <MenuAction
                    label="Return to app"
                    icon={{
                      ios: "arrow.uturn.backward",
                      android: "arrow_back",
                    }}
                    onPress={returnToApp}
                  />
                  <MenuAction
                    label="Reset"
                    icon={{
                      ios: "arrow.counterclockwise",
                      android: "restart_alt",
                    }}
                    danger
                    onPress={() => setConfirming(true)}
                  />
                </>
              )}
            </ScrollView>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function MenuAction({
  label,
  icon,
  danger,
  onPress,
}: {
  label: string;
  icon?: SymbolViewProps["name"];
  danger?: boolean;
  onPress: () => void;
}) {
  const color = danger ? palette.destructive : palette.foreground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      onPress={onPress}
    >
      {icon && <SymbolView name={icon} tintColor={color} size={19} />}
      <Text style={[styles.label, { color }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)" },
  rotated: { transform: [{ rotate: "180deg" }] },
  anchor: {
    position: "absolute",
    top: "50%",
    left: 12,
    right: 12,
    paddingTop: 12,
    alignItems: "flex-end",
  },
  menu: {
    width: 240,
    maxWidth: "100%",
    flexShrink: 1,
    borderRadius: 20,
    overflow: "hidden",
    backgroundColor: palette.card,
    borderColor: palette.border,
    borderWidth: StyleSheet.hairlineWidth,
  },
  header: { flexDirection: "row", alignItems: "center", paddingLeft: 18 },
  title: {
    flex: 1,
    color: palette.foreground,
    fontSize: 17,
    fontWeight: "700",
    paddingVertical: 12,
  },
  close: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: "center",
    justifyContent: "center",
  },
  description: {
    color: palette.mutedForeground,
    fontSize: 15,
    paddingHorizontal: 18,
    paddingBottom: 14,
  },
  row: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 18,
    paddingVertical: 12,
    gap: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: palette.border,
  },
  pressed: { backgroundColor: palette.secondary },
  label: {
    flexShrink: 1,
    fontSize: 16,
    fontWeight: "500",
    color: palette.foreground,
  },
});
