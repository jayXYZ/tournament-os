import { useIsFocused } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Platform, Text, View } from "react-native";
import { useBooting } from "@/lib/booting";
import { usePlayerConnection } from "@/lib/player-connection";
import { Action, ui } from "./player/controls";
import { UnverifiedViewerActions } from "./unverified-viewer-actions";

export function ConnectionStatus() {
  const { status, retry } = usePlayerConnection();
  const focused = useIsFocused();
  const booting = useBooting();
  const [slow, setSlow] = useState(false);
  // The payment screen also shows this while a live session is rechecked.
  const waiting = status === "checking" || status === "connecting";
  if (!waiting && slow) setSlow(false);
  useEffect(() => {
    if (!waiting || slow) return;
    const timer = setTimeout(() => setSlow(true), 8000);
    return () => clearTimeout(timer);
  }, [waiting, slow]);
  const message =
    status === "connecting" && !slow
      ? "Connecting… Life Tracker still works."
      : status === "offline" || status === "connecting"
        ? "Offline. Reconnecting automatically. Check pending changes before retrying. Life Tracker still works."
        : status === "unverified"
          ? "We couldn’t verify your account."
          : status === "failed" || slow
            ? "Can’t refresh event data. Check your connection and try again. If account loading stalls, reopen the app."
            : "Checking connection and access…";
  // Android's live region stays silent when BootScreen uncovers text that was
  // already there, so announce that once.
  const covered = useRef(booting);
  useEffect(() => {
    const uncovered = covered.current && !booting;
    covered.current = booting;
    if (focused && !booting && (Platform.OS === "ios" || uncovered))
      AccessibilityInfo.announceForAccessibility(message);
  }, [message, focused, booting]);
  return (
    <View style={ui.content}>
      <Text accessibilityLiveRegion="polite" style={ui.text}>
        {message}
      </Text>
      {status === "unverified" ? (
        <UnverifiedViewerActions />
      ) : (
        (status === "failed" || (status === "checking" && slow)) && (
          <Action
            label="Try again"
            onPress={() => {
              setSlow(false);
              retry();
            }}
          />
        )
      )}
    </View>
  );
}
