import { BlurTargetView, BlurView } from "expo-blur";
import { Tabs, type BottomTabBarProps } from "expo-router/js-tabs";
import { SymbolView } from "expo-symbols";
import { useEffect, useRef, useState, type RefObject } from "react";
import {
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  withSpring,
} from "react-native-reanimated";

import { palette } from "@/lib/palette";
import { tabGap, tabHeight } from "@/lib/tab-spacing";

const hasBlur = Number(Platform.Version) >= 31;

const tabs = [
  { name: "(home)", label: "Tournament", icon: "swords" },
  { name: "life-tracker", label: "Life tracker", icon: "favorite" },
  { name: "(settings)", label: "Settings", icon: "settings" },
] as const;

export function PlayerTabs({ hidden }: { hidden: boolean }) {
  // Each stack stays mounted. Sample only the active one and keep the
  // floating bar outside both targets so it never blurs itself.
  const home = useRef<View>(null);
  const settings = useRef<View>(null);
  const target = (name: string) => (name === "(settings)" ? settings : home);
  return (
    <Tabs
      backBehavior="history"
      screenOptions={{ headerShown: false }}
      screenLayout={({ children, route }) =>
        !hasBlur || route.name === "life-tracker" ? (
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
        <Tabs.Screen key={name} name={name} options={{ title: label }} />
      ))}
    </Tabs>
  );
}

function GlassBar({
  state,
  navigation,
  insets,
  target,
}: BottomTabBarProps & { target: RefObject<View | null> }) {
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
                if (
                  selected &&
                  route.name === "(home)" &&
                  (route.state?.index ?? 0) > 0
                )
                  return;
                const event = navigation.emit({
                  type: "tabPress",
                  target: route.key,
                  canPreventDefault: true,
                });
                if (!selected && !event.defaultPrevented)
                  navigation.navigate(route.name);
              }}
              onLongPress={() =>
                navigation.emit({ type: "tabLongPress", target: route.key })
              }
              style={({ pressed }) => [
                styles.item,
                { width: itemWidth },
                pressed && styles.pressed,
              ]}
            >
              <SymbolView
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
