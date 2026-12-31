import { Stack } from "expo-router";
import { tabClearance } from "@/lib/tab-spacing";
import { palette } from "@/lib/palette";

// Deep links to events and join codes still have a way back to the list.
export const unstable_settings = { anchor: "index" };

export default function HomeStack() {
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: palette.background },
      }}
    >
      <Stack.Screen name="index" options={{ title: "Home" }} />
      <Stack.Screen
        name="notice"
        options={{
          headerShown: true,
          title: "Notification",
          contentStyle: { paddingBottom: tabClearance },
        }}
      />
      <Stack.Screen
        name="tournaments/[code]"
        options={{
          headerShown: true,
          title: "Tournament",
          headerBackButtonDisplayMode: "minimal",
          contentStyle: { paddingBottom: tabClearance },
          headerStyle: { backgroundColor: palette.background },
          headerTintColor: palette.foreground,
        }}
      />
      <Stack.Screen
        name="tournaments/[code]/payment"
        options={{
          headerShown: true,
          title: "Registration payment",
          contentStyle: { paddingBottom: tabClearance },
        }}
      />
      {/* Keep the scanner on the stack so a scanned join screen gets
          a back arrow that returns to the camera. */}
      <Stack.Screen
        name="scan"
        options={{
          // The join screen's back button reads it.
          title: "Scan",
          animation: "slide_from_bottom",
          gestureEnabled: false,
        }}
      />
      <Stack.Screen
        name="join/[code]"
        options={{
          headerShown: true,
          title: "Join event",
          headerStyle: { backgroundColor: palette.background },
          headerTintColor: palette.foreground,
        }}
      />
    </Stack>
  );
}
