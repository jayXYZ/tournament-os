import {
  Keyboard,
  Pressable,
  Text,
  useWindowDimensions,
  View,
} from "react-native";

import { ui } from "./controls";

export function TabBar<Name extends string>({
  tabs,
  tab,
  select,
}: {
  tabs: readonly Name[];
  tab: Name;
  select: (name: Name) => void;
}) {
  const { fontScale, width } = useWindowDimensions();
  // Remeasure native labels after a live type change. Let wider labels
  // claim more room before wrapping, keeping the active panel mounted.
  return (
    <View
      key={fontScale}
      accessibilityRole="tablist"
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        paddingHorizontal: 8,
        gap: 4,
      }}
    >
      {tabs.map((name) => (
        <Pressable
          key={name}
          accessibilityRole="tab"
          accessibilityState={{ selected: tab === name }}
          onPress={() => {
            Keyboard.dismiss();
            select(name);
          }}
          style={[
            ui.button,
            {
              paddingHorizontal: 3,
              flexGrow: 1,
              flexBasis: width / fontScale < 375 ? "45%" : "auto",
            },
            tab === name && ui.selected,
          ]}
        >
          <Text style={[ui.buttonText, tab === name && ui.selectedText]}>
            {name}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
