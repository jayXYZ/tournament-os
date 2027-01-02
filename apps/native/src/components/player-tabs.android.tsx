import { BlurTargetView, BlurView } from "expo-blur";
import { usePathname } from "expo-router";
import { Tabs, type BottomTabBarProps } from "expo-router/js-tabs";
import { ControlSymbol } from "@/components/control-symbol";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Animated,
  Easing,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";

import { palette } from "@/lib/palette";
import { useReducedMotion } from "@/lib/reduced-motion";
import type { PlayerTabsProps } from "@/lib/tracker-menu";
import { tabGap, tabHeight } from "@/lib/tab-spacing";

const hasBlur = Number(Platform.Version) >= 31;

const tabs = [
  { name: "(home)", label: "Tournament", icon: "swords" },
  { name: "life-tracker", label: "Life tracker", icon: "favorite" },
  { name: "(settings)", label: "Settings", icon: "settings" },
] as const;

export function PlayerTabs({ hidden, trackerListeners }: PlayerTabsProps) {
  // Each stack stays mounted. Sample only the active one and keep the
  // floating bar outside the targets so it never blurs itself.
  const home = useRef<ComponentRef<typeof View>>(null);
  const settings = useRef<ComponentRef<typeof View>>(null);
  const tracker = useRef<ComponentRef<typeof View>>(null);
  // Jump until the setting has been read.
  const animated = useReducedMotion() === false;
  function target(name: string) {
    if (name === "life-tracker") return tracker;
    return name === "(settings)" ? settings : home;
  }
  return (
    <Tabs
      backBehavior="history"
      screenOptions={{ headerShown: false }}
      screenLayout={({ children, route }) =>
        !hasBlur ? (
          children
        ) : (
          <BlurTargetView ref={target(route.name)} style={styles.screen}>
            {children}
          </BlurTargetView>
        )
      }
      tabBar={(props) => {
        const { name } = props.state.routes[props.state.index];
        return (
          <Presence
            hidden={hidden}
            // iOS 18 and later animate the native bar.
            animated={animated && name === "life-tracker"}
          >
            <GlassBar {...props} animated={animated} target={target(name)} />
          </Presence>
        );
      }}
    >
      {tabs.map(({ name, label }) => (
        <Tabs.Screen
          key={name}
          name={name}
          listeners={name === "life-tracker" ? trackerListeners : undefined}
          options={{ title: label }}
        />
      ))}
    </Tabs>
  );
}

// Unmounts the bar while it is hidden or the keyboard is up. Over the tracker
// it slides in and out, and stays mounted until it has left.
function Presence({
  hidden,
  animated,
  children,
}: {
  hidden: boolean;
  animated: boolean;
  children: ReactNode;
}) {
  const [typing, setTyping] = useState(() => Keyboard.isVisible());
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", () => setTyping(true));
    const hide = Keyboard.addListener("keyboardDidHide", () =>
      setTyping(false),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  const shown = !hidden && !typing;
  const [mounted, setMounted] = useState(shown);
  const present = shown || (animated && mounted);
  if (mounted !== present) setMounted(present);
  const [progress] = useState(() => new Animated.Value(animated ? 0 : 1));
  useLayoutEffect(() => {
    if (!animated || !present) {
      progress.setValue(shown ? 1 : 0);
      return;
    }
    // A native animation can finish just before it is stopped and report it
    // afterwards. Ignore that, or an old exit would cut a newer one short.
    let active = true;
    const motion = Animated.timing(progress, {
      toValue: shown ? 1 : 0,
      duration: shown ? 180 : 240,
      easing: Easing.inOut(Easing.quad),
      useNativeDriver: true,
    });
    motion.start(({ finished }) => {
      if (active && finished && !shown) setMounted(false);
    });
    return () => {
      active = false;
      motion.stop();
    };
  }, [shown, present, animated, progress]);

  if (!present) return null;
  return (
    <Animated.View
      aria-hidden={!shown}
      importantForAccessibility={shown ? "auto" : "no-hide-descendants"}
      style={[
        styles.presence,
        {
          pointerEvents: shown ? "box-none" : "none",
          opacity: progress,
          transform: [
            {
              translateY: progress.interpolate({
                inputRange: [0, 1],
                outputRange: [25, 0],
              }),
            },
          ],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}

function GlassBar({
  state,
  emitter,
  navigateToTab,
  insets,
  animated,
  target,
}: BottomTabBarProps & {
  animated: boolean;
  target: RefObject<ComponentRef<typeof View> | null>;
}) {
  const path = usePathname();
  const { width } = useWindowDimensions();
  const itemWidth = Math.min(
    76,
    (width - insets.left - insets.right - 32) / tabs.length,
  );
  const index = state.index;
  const offset = index * itemWidth;
  const [highlight] = useState(() => new Animated.Value(offset));
  useEffect(() => {
    if (!animated) {
      highlight.setValue(offset);
      return;
    }
    const spring = Animated.spring(highlight, {
      toValue: offset,
      damping: 23,
      stiffness: 300,
      mass: 4,
      useNativeDriver: true,
    });
    spring.start();
    return () => spring.stop();
  }, [offset, animated, highlight]);

  return (
    <View
      style={[
        styles.overlay,
        {
          paddingBottom: insets.bottom + tabGap,
          paddingLeft: insets.left,
          paddingRight: insets.right,
        },
      ]}
    >
      <View style={styles.fade} />
      <View accessibilityRole="tablist" style={styles.bar}>
        {hasBlur && (
          <BlurView
            blurTarget={target}
            blurMethod="dimezisBlurViewSdk31Plus"
            intensity={80}
            tint="dark"
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
          />
        )}
        <View style={styles.surface} />
        <Animated.View
          style={[
            styles.highlight,
            { width: itemWidth, transform: [{ translateX: highlight }] },
          ]}
        />
        {state.routes.map((route, i) => {
          const tab = tabs.find(({ name }) => name === route.name);
          if (!tab) return null;
          const { label, icon } = tab;
          const selected = index === i;
          const color = selected ? palette.primary : "#D0CDC7";
          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityLabel={label}
              aria-selected={selected}
              onPress={() => {
                // A repeated tabPress pops the nested stack. Only Back should
                // leave an open tournament and return to the list.
                if (selected && route.name === "(home)" && path !== "/") return;
                const event = emitter.emit({
                  type: "tabPress",
                  target: route.key,
                  canPreventDefault: true,
                });
                if (!selected && !event.defaultPrevented)
                  navigateToTab(route.key);
              }}
              onLongPress={() =>
                emitter.emit({ type: "tabLongPress", target: route.key })
              }
              style={({ pressed }) => [
                styles.item,
                { width: itemWidth },
                pressed && styles.pressed,
              ]}
            >
              <ControlSymbol
                name={{ android: icon }}
                size={27}
                tintColor={color}
              />
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  presence: { position: "absolute", bottom: 0, left: 0, right: 0 },
  overlay: {
    pointerEvents: "box-none",
    alignItems: "center",
  },
  fade: {
    pointerEvents: "none",
    ...StyleSheet.absoluteFill,
    top: -32,
    experimental_backgroundImage:
      "linear-gradient(to bottom, rgba(0,0,0,0), rgba(0,0,0,0.65) 62%, #000000)",
  },
  bar: {
    height: tabHeight,
    padding: 4,
    flexDirection: "row",
    borderRadius: tabHeight / 2,
    overflow: "hidden",
    backgroundColor: hasBlur ? "transparent" : palette.secondary,
    boxShadow: "0 3px 12px rgba(0,0,0,0.35)",
  },
  surface: {
    pointerEvents: "none",
    ...StyleSheet.absoluteFill,
    borderRadius: tabHeight / 2,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.16)",
    borderTopColor: "rgba(255,255,255,0.32)",
    experimental_backgroundImage:
      "linear-gradient(165deg, rgba(255,255,255,0.10), rgba(255,255,255,0.025) 65%, rgba(255,255,255,0.07))",
  },
  highlight: {
    pointerEvents: "none",
    position: "absolute",
    left: 4,
    top: 4,
    bottom: 4,
    borderRadius: tabHeight / 2,
    backgroundColor: "rgba(255,255,255,0.14)",
  },
  item: {
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tabHeight / 2,
  },
  pressed: { backgroundColor: "rgba(255,255,255,0.09)" },
});
