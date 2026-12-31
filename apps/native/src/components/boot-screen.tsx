import { usePathname, useRouter } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { useEffect, useLayoutEffect, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  Platform,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { BrandMark } from "@/components/brand-mark";
import { Button } from "@/components/button";
import { palette } from "@/lib/palette";
import { usePlayerConnection } from "@/lib/player-connection";

// Matches the splash image's `imageWidth` in app.config.ts, so the native
// splash hands over without the mark moving.
const MARK = 120;
const SLOW_MS = 3000;
// ConnectionStatus starts the same eight-second wait underneath. When this
// screen gives up, the one behind it already explains what is wrong.
const LIMIT_MS = 8000;

// Covers the navigator from launch until the first connection attempt
// settles, then never returns. The navigator mounts underneath, so links and
// queries start right away. Life Tracker works offline: a link to it skips
// this screen, and a slow connection offers it.
export function BootScreen({ onDone }: { onDone: () => void }) {
  const { status } = usePlayerConnection();
  const onTracker = usePathname() === "/life-tracker";
  const router = useRouter();
  const [stage, setStage] = useState<"booting" | "leaving" | "gone">("booting");
  const [slow, setSlow] = useState(false);
  const [opacity] = useState(() => new Animated.Value(1));
  const booting = stage === "booting";
  const waiting = status === "connecting" || status === "checking";
  if (booting && (!waiting || onTracker)) setStage("leaving");

  useEffect(() => {
    if (!booting) return;
    const offer = setTimeout(() => setSlow(true), SLOW_MS);
    const limit = setTimeout(() => setStage("leaving"), LIMIT_MS);
    return () => {
      clearTimeout(offer);
      clearTimeout(limit);
    };
  }, [booting]);

  useEffect(() => {
    if (slow && Platform.OS === "ios")
      AccessibilityInfo.announceForAccessibility(
        "Still connecting. You can use Life Tracker while you wait.",
      );
  }, [slow]);

  const leaving = stage === "leaving";
  useLayoutEffect(() => {
    if (!leaving) return;
    // The mark may not have loaded yet, or may have failed to.
    SplashScreen.hide();
    onDone();
    const fade = Animated.timing(opacity, {
      toValue: 0,
      duration: 240,
      useNativeDriver: true,
      isInteraction: false,
    });
    fade.start(({ finished }) => {
      if (finished) setStage("gone");
    });
    return () => fade.stop();
  }, [leaving, opacity, onDone]);

  if (stage === "gone") return null;
  return (
    <Animated.View
      accessibilityViewIsModal={!leaving}
      accessibilityElementsHidden={leaving}
      importantForAccessibility={leaving ? "no-hide-descendants" : "auto"}
      style={[styles.screen, leaving && styles.leaving, { opacity }]}
    >
      <BrandMark size={MARK} onLoadEnd={SplashScreen.hide} />
      <View style={styles.below}>
        <ActivityIndicator
          accessibilityLabel="Connecting"
          color={palette.mutedForeground}
        />
        {slow && (
          <>
            <Text accessibilityLiveRegion="polite" style={styles.text}>
              Still connecting. You can use Life Tracker while you wait.
            </Text>
            <Button
              label="Open Life Tracker"
              variant="outline"
              onPress={() => router.navigate("/life-tracker")}
            />
          </>
        )}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  screen: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: palette.background,
    // Above the elevated toasts, which Android draws over later siblings.
    zIndex: 20,
    elevation: 20,
  },
  leaving: { pointerEvents: "none" },
  // Out of the flow, so the mark stays centered as this fills in.
  below: {
    position: "absolute",
    top: "50%",
    left: 32,
    right: 32,
    marginTop: MARK / 2 + 32,
    alignItems: "center",
    gap: 20,
  },
  text: {
    color: palette.mutedForeground,
    fontSize: 16,
    textAlign: "center",
  },
});
