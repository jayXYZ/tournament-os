import { usePathname } from "expo-router";
import { useState } from "react";
import { PlayerTabs } from "@/components/player-tabs";
import { TableTrackerSync } from "@/components/table-tracker-sync";
import { TabTournamentProvider } from "@/lib/tab-tournament";
import { TrackerMenuContext, type TrackerMenuSide } from "@/lib/tracker-menu";

export const unstable_settings = { initialRouteName: "(home)" };

export default function PlayerTabsLayout() {
  const path = usePathname();
  const [side, select] = useState<TrackerMenuSide>(null);
  const close = () => select(null);
  const fullScreen =
    (path === "/life-tracker" && side === null) ||
    path === "/scan" ||
    path.startsWith("/join/");

  return (
    <TabTournamentProvider>
      <TableTrackerSync />
      <TrackerMenuContext value={{ side, select }}>
        <PlayerTabs
          hidden={fullScreen}
          trackerListeners={{ tabPress: close, blur: close }}
        />
      </TrackerMenuContext>
    </TabTournamentProvider>
  );
}
