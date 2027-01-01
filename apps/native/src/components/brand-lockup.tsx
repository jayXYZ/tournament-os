import type { ReactNode } from "react";
import { Animated, StyleSheet, Text, View } from "react-native";
import { BrandMark } from "@/components/brand-mark";
import { useArrival } from "@/lib/booting";
import { palette } from "@/lib/palette";

const MARK = 72;
// The mark's image is clear for 70 of its 480 units on each side. The lockup
// leaves that out, so its edges are the ones you see.
const CLEAR = (MARK * 70) / 480;

// The mark with the name stacked beside it. At launch BootScreen's mark flies
// onto this one, which stays hidden until it lands. The name follows it in
// from the right, far enough behind that the two never overlap.
export function BrandLockup() {
  const { mark, progress } = useArrival();
  return (
    <View style={styles.lockup}>
      <Animated.View
        ref={mark}
        style={[
          styles.mark,
          {
            opacity: progress.interpolate({
              inputRange: [0, 0.999, 1],
              outputRange: [0, 0, 1],
            }),
          },
        ]}
      >
        <BrandMark size={MARK} />
      </Animated.View>
      <Arriving from={0.7} to={1} x={24}>
        <Text
          accessibilityRole="header"
          accessibilityLabel="Paper Pairings"
          maxFontSizeMultiplier={1.35}
          style={styles.name}
        >
          {"Paper\nPairings"}
        </Text>
      </Arriving>
    </View>
  );
}

// Eases its children in over part of the mark's flight, `from` and `to` being
// points in its progress. Once that is over they are simply there.
export function Arriving({
  from,
  to,
  x = 0,
  y = 0,
  children,
}: {
  from: number;
  to: number;
  x?: number;
  y?: number;
  children: ReactNode;
}) {
  const { progress } = useArrival();
  const ramp = (start: number, end: number) =>
    progress.interpolate({
      inputRange: [from, to],
      outputRange: [start, end],
      extrapolate: "clamp",
    });
  return (
    <Animated.View
      style={{
        opacity: ramp(0, 1),
        transform: [{ translateX: ramp(x, 0) }, { translateY: ramp(y, 0) }],
      }}
    >
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  lockup: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 14 - CLEAR,
    marginBottom: 12,
  },
  mark: { marginLeft: -CLEAR },
  name: {
    color: palette.foreground,
    fontSize: 34,
    lineHeight: 37,
    fontWeight: "800",
  },
});
