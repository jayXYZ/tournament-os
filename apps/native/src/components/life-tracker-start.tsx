import { useLayoutEffect, useState } from "react";
import { Animated, StyleSheet } from "react-native";

import { Button } from "@/components/button";
import { palette } from "@/lib/palette";

// Dims the counters until the player picks a game, then fades while the tab
// bar moves out of the way. The buttons sit between the two totals.
export function LifeTrackerStart({
  leaving,
  resumable,
  onContinue,
  onNewGame,
  onGone,
}: {
  leaving: boolean;
  resumable: boolean;
  onContinue: () => void;
  onNewGame: () => void;
  onGone: () => void;
}) {
  const [opacity] = useState(() => new Animated.Value(1));
  // Starting a new game clears the old one. Keep the same buttons for the fade.
  const [offerContinue, setOfferContinue] = useState(resumable);
  if (!leaving && offerContinue !== resumable) setOfferContinue(resumable);

  useLayoutEffect(() => {
    if (!leaving) return;
    const fade = Animated.timing(opacity, {
      toValue: 0,
      duration: 240,
      useNativeDriver: true,
      isInteraction: false,
    });
    fade.start(({ finished }) => {
      if (finished) onGone();
    });
    return () => fade.stop();
  }, [leaving, opacity, onGone]);

  return (
    <Animated.View
      accessibilityElementsHidden={leaving}
      importantForAccessibility={leaving ? "no-hide-descendants" : "auto"}
      style={[styles.scrim, leaving && styles.leaving, { opacity }]}
    >
      {offerContinue && (
        <Button label="Continue" onPress={onContinue} style={styles.button} />
      )}
      <Button
        label="New game"
        variant={offerContinue ? "outline" : "primary"}
        onPress={onNewGame}
        style={[styles.button, offerContinue && styles.secondary]}
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  scrim: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    backgroundColor: "rgba(0,0,0,0.6)",
  },
  // Absorb a double tap so it can't reach the counters underneath.
  leaving: { pointerEvents: "box-only" },
  button: { width: 220 },
  secondary: { backgroundColor: palette.card },
});
