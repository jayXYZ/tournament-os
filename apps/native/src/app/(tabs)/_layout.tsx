import { usePathname } from "expo-router";
import { NativeTabs } from "expo-router/unstable-native-tabs";
import { Platform } from "react-native";

import { palette } from "@/lib/palette";
import { TabTournamentProvider } from "@/lib/tab-tournament";

export const unstable_settings = { initialRouteName: "(home)" };

export default function PlayerTabs() {
  const path = usePathname();
  const fullScreen =
    path === "/life-tracker" || path === "/scan" || path.startsWith("/join/");

  return (
    <TabTournamentProvider>
      <NativeTabs
        hidden={fullScreen}
        backBehavior="history"
        tintColor={palette.primary}
        backgroundColor={
          Platform.OS === "android" ? palette.background : undefined
        }
        indicatorColor={palette.secondary}
        labelVisibilityMode="labeled"
      >
        <NativeTabs.Trigger name="(home)">
          <NativeTabs.Trigger.Icon
            sf={{ default: "house", selected: "house.fill" }}
            md="home"
          />
          <NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="life-tracker" disableAutomaticContentInsets>
          <NativeTabs.Trigger.Icon
            sf={{ default: "heart", selected: "heart.fill" }}
            md="favorite"
          />
          <NativeTabs.Trigger.Label>Life tracker</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="notifications">
          <NativeTabs.Trigger.Icon
            sf={{ default: "bell", selected: "bell.fill" }}
            md="notifications"
          />
          <NativeTabs.Trigger.Label>Notifications</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      </NativeTabs>
    </TabTournamentProvider>
  );
}
