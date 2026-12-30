import { BlurTargetView, BlurView } from "expo-blur";
import { usePathname } from "expo-router";
import { Tabs, type BottomTabBarProps } from "expo-router/js-tabs";
import { ControlSymbol } from "@/components/control-symbol";
import {
  useEffect,
  useRef,
  useState,
  type ComponentRef,
  type RefObject,
} from "react";
import {
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, {
  FadeInDown,
  useAnimatedStyle,
  withSpring,
} from "react-native-reanimated";

import { palette } from "@/lib/palette";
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
      tabBar={(props) =>
        hidden ? null : (
          <GlassBar
            {...props}
            target={target(props.state.routes[props.state.index].name)}
          />
        )
      }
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

function GlassBar({
  state,
  emitter,
  navigateToTab,
  insets,
  target,
}: BottomTabBarProps & {
  target: RefObject<ComponentRef<typeof View> | null>;
}) {
  const path = usePathname();
  const { width } = useWindowDimensions();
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
  const itemWidth = Math.min(
    76,
    (width - insets.left - insets.right - 32) / tabs.length,
  );
  const index = state.index;
  const onTracker = state.routes[index].name === "life-tracker";
  const highlight = useAnimatedStyle(() => ({
    transform: [
      {
        translateX: withSpring(index * itemWidth, {
          damping: 23,
          stiffness: 300,
        }),
      },
    ],
  }));

  if (typing) return null;
  return (
    <Animated.View
      entering={onTracker ? FadeInDown.duration(180) : undefined}
      style={[
        styles.overlay,
        {
          paddingBottom: insets.bottom + tabGap,
          paddingLeft: insets.left,
          paddingRight: insets.right,
        },
      ]}
    >
      {/* Nothing scrolls under the bar on the tracker, and its menu reaches
          down beside the bar on a tablet. */}
      {!onTracker && <View style={styles.fade} />}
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
          style={[styles.highlight, { width: itemWidth }, highlight]}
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
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  overlay: {
    pointerEvents: "box-none",
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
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
