import { useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { palette } from "@/lib/palette";

const items = [
  { path: "/", label: "Home", icon: { ios: "house", android: "home" } },
  {
    path: "/life-tracker",
    label: "Life tracker",
    icon: { ios: "heart", android: "favorite" },
  },
  {
    path: "/notifications",
    label: "Notifications",
    icon: { ios: "bell", android: "notifications" },
  },
] as const;

// Keep the event on the stack so Done or Back returns to the same tab and
// draft. Only Home dismisses the whole stack.
export function BottomMenu({
  current,
  code,
}: {
  current?: "/" | "/notifications";
  code?: string;
}) {
  const router = useRouter();
  return (
    <View style={styles.bar}>
      {items.map(({ path, label, icon }) => {
        const selected = current === path;
        const color = selected ? palette.foreground : palette.mutedForeground;
        return (
          <Pressable
            key={path}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ selected }}
            onPress={() => {
              if (selected) return;
              if (path === "/") router.dismissTo("/");
              else
                router.navigate(
                  code ? { pathname: path, params: { code } } : path,
                );
            }}
            style={({ pressed }) => [styles.item, pressed && styles.pressed]}
          >
            <View style={[styles.icon, selected && styles.selected]}>
              <SymbolView name={icon} size={22} tintColor={color} />
            </View>
            <Text style={[styles.label, { color }]}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    backgroundColor: palette.background,
    borderTopColor: palette.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 6,
  },
  item: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 8,
    gap: 3,
  },
  icon: {
    width: 56,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  selected: { backgroundColor: palette.secondary },
  label: { fontSize: 12, fontWeight: "600", textAlign: "center" },
  pressed: { opacity: 0.65 },
});
