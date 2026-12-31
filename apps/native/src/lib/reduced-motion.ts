import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";

// Tracks the OS "reduce motion" setting so animations can cut or fade
// instead of moving, the native counterpart of prefers-reduced-motion on the web.
// Undefined until the setting has been read.
export function useReducedMotion() {
  const [reduced, setReduced] = useState<boolean>();
  useEffect(() => {
    let cancelled = false;
    AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (!cancelled) setReduced(enabled);
    });
    const subscription = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      setReduced,
    );
    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, []);
  return reduced;
}
