import { Stack } from "expo-router";
import { palette } from "@/lib/palette";

// Keep /notifications links working with Settings as the back destination.
export const unstable_settings = { anchor: "settings" };

export default function SettingsStack() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: palette.background },
        headerTintColor: palette.foreground,
        headerShadowVisible: false,
        contentStyle: { backgroundColor: palette.background },
      }}
    >
      <Stack.Screen
        name="settings"
        options={{
          title: "Settings",
          headerShown: false,
        }}
      />
      <Stack.Screen name="player-name" options={{ title: "Player name" }} />
      <Stack.Screen
        name="notifications"
        options={({ route }) => {
          const params = route.params as
            | { code?: string; scope?: string }
            | undefined;
          return {
            title:
              params?.code && params.scope !== "account"
                ? "Event notifications"
                : "Notifications",
          };
        }}
      />
    </Stack>
  );
}
