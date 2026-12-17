import { usePathname } from "expo-router";
import { PlayerTabs } from "@/components/player-tabs";
import { TabTournamentProvider } from "@/lib/tab-tournament";

export const unstable_settings = { initialRouteName: "(home)" };

export default function PlayerTabsLayout() {
  const path = usePathname();
  const fullScreen =
    path === "/life-tracker" || path === "/scan" || path.startsWith("/join/");

  return (
    <TabTournamentProvider>
      <PlayerTabs hidden={fullScreen} />
    </TabTournamentProvider>
  );
}
