import { userErrorMessage } from "@paper-pairings/core";
import { Component, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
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

type RetryState = { failure: { message: string | null } | null };

export class RetryBoundary extends Component<
  {
    children: ReactNode;
    hideFallback?: boolean;
    scrollable?: boolean;
    onFailure?: () => void;
    fallback?: (retry: () => void) => ReactNode;
    message?: string;
  },
  RetryState
> {
  state: RetryState = { failure: null };
  static getDerivedStateFromError(error: unknown) {
    return {
      failure: { message: userErrorMessage(error) },
    };
  }
  componentDidCatch() {
    this.props.onFailure?.();
  }
  componentDidUpdate(previous: { hideFallback?: boolean }) {
    // Try again when a failure stops being hidden.
    if (previous.hideFallback && !this.props.hideFallback && this.state.failure)
      this.setState({ failure: null });
  }
  render() {
    if (!this.state.failure) return this.props.children;
    if (this.props.hideFallback) return null;
    const retry = () => this.setState({ failure: null });
    if (this.props.fallback) return this.props.fallback(retry);
    const content = (
      <View style={ui.content}>
        <Text accessibilityRole="alert" style={ui.error}>
          {this.state.failure.message ??
            this.props.message ??
            "Could not load event data. Check your connection."}
        </Text>
        <Action label="Retry" onPress={retry} />
      </View>
    );
    return this.props.scrollable ? (
      <ScrollView style={ui.fill}>{content}</ScrollView>
    ) : (
      content
    );
  }
}

// A standings or decklist screen can hold 2,048 rows. Keep three screens of
// them mounted on each side of the visible one, instead of the default ten.
export const listWindow = 7;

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
    minHeight: 48,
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
