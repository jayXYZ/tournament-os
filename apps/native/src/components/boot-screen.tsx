import { usePathname, useRouter } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { useEffect, useLayoutEffect, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  BackHandler,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BrandMark } from "@/components/brand-mark";
import { Button } from "@/components/button";
import { palette } from "@/lib/palette";
import { usePlayerConnection } from "@/lib/player-connection";

// Matches the splash image's `imageWidth` in app.config.ts, so the native
// splash hands over without the mark moving.
const MARK = 120;
const SLOW_MS = 3000;
// A ConnectionStatus mounted at launch waits the same eight seconds, so it
// normally explains what is wrong by the time this screen gives up. A socket
// drop restarts its wait.
const LIMIT_MS = 8000;

// Covers the navigator from launch until the first connection attempt
// settles, then never returns. The navigator mounts underneath, so links and
// queries start right away. Life Tracker works offline: a link to it skips
// this screen, and a slow connection offers it.
export function BootScreen({ onDone }: { onDone: () => void }) {
  const { status } = usePlayerConnection();
  const onTracker = usePathname() === "/life-tracker";
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [stage, setStage] = useState<"booting" | "leaving" | "gone">(
    onTracker ? "gone" : "booting",
  );
  const [slow, setSlow] = useState(false);
  const [opacity] = useState(() => new Animated.Value(1));
  const booting = stage === "booting";
  // The first socket can drop while the session is verified. That is still
  // the first attempt, so "offline" keeps waiting too.
  const settled =
    status === "live" || status === "unverified" || status === "failed";
  if (booting && (settled || onTracker)) setStage("leaving");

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
    if (booting && slow && Platform.OS === "ios")
      AccessibilityInfo.announceForAccessibility(
        "Still connecting. You can use Life Tracker while you wait.",
      );
  }, [booting, slow]);

  // Android's Back would otherwise pop the hidden screen a link opened. Leave
  // the app instead, as from the splash. The navigator's own listener is
  // added in the same commit but after this one, and the last one added runs
  // first, so wait a tick.
  useEffect(() => {
    if (!booting || Platform.OS !== "android") return;
    let back: ReturnType<typeof BackHandler.addEventListener> | undefined;
    const tick = setTimeout(() => {
      back = BackHandler.addEventListener("hardwareBackPress", () => {
        BackHandler.exitApp();
        return true;
      });
    });
    return () => {
      clearTimeout(tick);
      back?.remove();
    };
  }, [booting]);

  useLayoutEffect(() => {
    if (booting) return;
    // The mark may not have loaded yet.
    SplashScreen.hide();
    onDone();
  }, [booting, onDone]);

  const leaving = stage === "leaving";
  useLayoutEffect(() => {
    if (!leaving) return;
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
  }, [leaving, opacity]);

  if (stage === "gone") return null;
  return (
    <Animated.View
      accessibilityViewIsModal={!leaving}
      accessibilityElementsHidden={leaving}
      importantForAccessibility={leaving ? "no-hide-descendants" : "auto"}
      style={[styles.screen, leaving && styles.leaving, { opacity }]}
    >
      <BrandMark size={MARK} onLoadEnd={SplashScreen.hide} />
      <ScrollView
        style={styles.below}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: insets.bottom + 16 },
        ]}
      >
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
      </ScrollView>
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
  // Out of the flow, so the mark stays centered as this fills in. Scrolls
  // when large text leaves no room for the button.
  below: {
    position: "absolute",
    top: "50%",
    bottom: 0,
    left: 0,
    right: 0,
    marginTop: MARK / 2 + 32,
  },
  content: {
    alignItems: "center",
    gap: 20,
    paddingHorizontal: 32,
  },
  text: {
    color: palette.mutedForeground,
    fontSize: 16,
    textAlign: "center",
  },
});
