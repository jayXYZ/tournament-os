import { Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

export const tabHeight = 60;
export const tabGap = 10;

// iOS adjusts scroll insets for native tabs. On Android the bar floats
// above the screen, so the last item needs room to scroll clear of it.
export const tabClearance = Platform.OS === "android" ? tabHeight + tabGap : 0;

export function useTabScrollInset() {
  const { bottom } = useSafeAreaInsets();
  return tabClearance ? tabClearance + bottom : 0;
}
