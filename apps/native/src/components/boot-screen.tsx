import { usePathname, useRouter } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentRef,
} from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  BackHandler,
  Easing,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  type View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BrandMark } from "@/components/brand-mark";
import { Button } from "@/components/button";
import type { Arrival } from "@/lib/booting";
import { palette } from "@/lib/palette";
import { usePlayerConnection } from "@/lib/player-connection";
import { useReducedMotion } from "@/lib/reduced-motion";

// Matches the splash image's `imageWidth` in app.config.ts, so the native
// splash hands over without the mark moving.
const MARK = 120;
const SLOW_MS = 3000;
// A ConnectionStatus mounted at launch waits the same eight seconds, so it
// normally explains what is wrong by the time this screen gives up. A socket
// drop restarts its wait.
const LIMIT_MS = 8000;

// Where the mark lands, relative to where it is now.
type Flight = { x: number; y: number; scale: number };

// Covers the navigator from launch until the first connection attempt
// settles, then never returns. The navigator mounts underneath, so links and
// queries start right away. Life Tracker works offline: a link to it skips
// this screen, and a slow connection offers it.
//
// It leaves by fading out, unless the signed-out home screen is behind it.
// Then the mark flies to that screen's own mark while the rest fades.
export function BootScreen({
  arrival,
  onDone,
}: {
  arrival: Arrival;
  onDone: () => void;
}) {
  const { status } = usePlayerConnection();
  const path = usePathname();
  const onTracker = path === "/life-tracker";
  const onHome = path === "/";
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [stage, setStage] = useState<"booting" | "leaving" | "gone">(
    onTracker ? "gone" : "booting",
  );
  const [slow, setSlow] = useState(false);
  const reduceMotion = useReducedMotion();
  const mark = useRef<ComponentRef<typeof View>>(null);
  // Undefined until the exit is chosen, null to fade.
  const [flight, setFlight] = useState<Flight | null>();
  const [opacity] = useState(() => new Animated.Value(1));
  const { progress } = arrival;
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

  const gone = stage === "gone";
  useLayoutEffect(() => {
    if (gone) progress.setValue(1);
  }, [gone, progress]);

  // The screen behind mounts in the same commit that settles the connection,
  // so its mark is ready to measure here.
  const choosing = stage === "leaving" && flight === undefined;
  useLayoutEffect(() => {
    if (!choosing) return;
    const from = mark.current;
    // Home stays mounted under a linked screen. Fade if the motion setting
    // is still unknown.
    const to = onHome && reduceMotion === false ? arrival.mark.current : null;
    if (!from || !to) {
      setFlight(null);
      return;
    }
    let stale = false;
    from.measureInWindow((x, y, width, height) =>
      to.measureInWindow((toX, toY, toWidth, toHeight) => {
        if (stale) return;
        setFlight(
          width && toWidth
            ? {
                x: toX + toWidth / 2 - (x + width / 2),
                y: toY + toHeight / 2 - (y + height / 2),
                scale: toWidth / width,
              }
            : null,
        );
      }),
    );
    return () => {
      stale = true;
    };
  }, [choosing, onHome, reduceMotion, arrival]);

  useLayoutEffect(() => {
    if (flight === undefined) return;
    // Under a fade the screen behind is simply there.
    if (!flight) progress.setValue(1);
    const exit = flight
      ? Animated.timing(progress, {
          toValue: 1,
          duration: 800,
          easing: Easing.bezier(0.5, 0, 0.1, 1),
          useNativeDriver: true,
          isInteraction: false,
        })
      : Animated.timing(opacity, {
          toValue: 0,
          duration: 240,
          useNativeDriver: true,
          isInteraction: false,
        });
    // Even if something cuts it short, or the lockup would stay hidden.
    exit.start(() => setStage("gone"));
    return () => exit.stop();
  }, [flight, opacity, progress]);

  if (gone) return null;
  const leaving = stage === "leaving";
  // A link or a dropped connection took away the screen the mark flies to.
  // Hide but stay mounted: a dropped connection unmounts the lockup, and
  // `progress` stops short once no view is using it.
  const lost = flight && !(onHome && status === "live");
  const ramp = (from: number, to: number, end = 1) =>
    progress.interpolate({
      inputRange: [0, end],
      outputRange: [from, to],
      extrapolate: "clamp",
    });
  return (
    <Animated.View
      accessibilityViewIsModal={!leaving}
      accessibilityElementsHidden={leaving}
      importantForAccessibility={leaving ? "no-hide-descendants" : "auto"}
      style={[
        styles.screen,
        leaving && styles.leaving,
        { opacity: lost ? 0 : opacity },
      ]}
    >
      <Animated.View
        style={[styles.background, { opacity: flight ? ramp(1, 0, 0.5) : 1 }]}
      />
      <Animated.View
        ref={mark}
        style={
          flight && {
            transform: [
              { translateX: ramp(0, flight.x) },
              { translateY: ramp(0, flight.y) },
              { scale: ramp(1, flight.scale) },
            ],
          }
        }
      >
        <BrandMark size={MARK} onLoadEnd={SplashScreen.hide} />
      </Animated.View>
      <Animated.View
        style={[styles.below, { opacity: flight ? ramp(1, 0, 0.2) : 1 }]}
      >
        <ScrollView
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
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  screen: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    // Above the elevated toasts, which Android draws over later siblings.
    zIndex: 20,
    elevation: 20,
  },
  background: {
    ...StyleSheet.absoluteFill,
    backgroundColor: palette.background,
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
