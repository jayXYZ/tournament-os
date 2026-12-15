import { userErrorMessage } from "@paper-pairings/core";
import { Component, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { palette } from "@/lib/palette";

export function Action({
  label,
  onPress,
  disabled = false,
  danger = false,
  primary = false,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  danger?: boolean;
  primary?: boolean;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        ui.button,
        primary && ui.selected,
        danger && { backgroundColor: palette.destructiveMuted },
        (disabled || pressed) && { opacity: 0.55 },
      ]}
    >
      <Text
        style={[ui.buttonText, primary && ui.selectedText, danger && ui.error]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export class RetryBoundary extends Component<
  { children: ReactNode; hideFallback?: boolean },
  { message: string | null }
> {
  state: { message: string | null } = { message: null };
  static getDerivedStateFromError(error: unknown) {
    return {
      message:
        userErrorMessage(error) ??
        "Could not load event data. Check your connection.",
    };
  }
  render() {
    if (!this.state.message) return this.props.children;
    if (this.props.hideFallback) return null;
    return (
      <View style={ui.content}>
        <Text accessibilityRole="alert" style={ui.error}>
          {this.state.message}
        </Text>
        <Action
          label="Retry"
          onPress={() => this.setState({ message: null })}
        />
      </View>
    );
  }
}

export const ui = StyleSheet.create({
  fill: { flex: 1 },
  content: { padding: 16, gap: 14 },
  stack: { gap: 10 },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  card: {
    padding: 16,
    gap: 8,
    borderRadius: 14,
    backgroundColor: palette.card,
  },
  title: { color: palette.foreground, fontWeight: "700", fontSize: 21 },
  text: {
    color: palette.foreground,
    fontSize: 16,
    fontVariant: ["tabular-nums"],
  },
  muted: {
    color: palette.mutedForeground,
    fontSize: 15,
    fontVariant: ["tabular-nums"],
  },
  error: { color: palette.destructive, fontSize: 16 },
  button: {
    minHeight: 46,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    justifyContent: "center",
    backgroundColor: palette.secondary,
  },
  buttonText: {
    color: palette.foreground,
    fontSize: 15,
    fontWeight: "600",
    textAlign: "center",
  },
  selected: { backgroundColor: palette.primary },
  selectedText: { color: palette.primaryForeground },
  input: {
    minHeight: 48,
    padding: 10,
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 8,
    color: palette.foreground,
    backgroundColor: palette.inputMuted,
    fontSize: 16,
  },
});
