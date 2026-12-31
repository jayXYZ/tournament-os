import { usePathname } from "expo-router";
import { useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PlayerTabs } from "@/components/player-tabs";
import { TabTournamentProvider } from "@/lib/tab-tournament";
import { TrackerMenuContext, type TrackerMenuSide } from "@/lib/tracker-menu";

export const unstable_settings = { initialRouteName: "(home)" };

export default function PlayerTabsLayout() {
  const path = usePathname();
  const { bottom } = useSafeAreaInsets();
  const [side, select] = useState<TrackerMenuSide>(null);
  const [playing, setPlaying] = useState(false);
  const onTracker = path === "/life-tracker";
  // Leaving the tracker closes its menu and dims it again behind the start choice.
  if (!onTracker && (playing || side)) {
    setPlaying(false);
    select(null);
  }
  const fullScreen =
    (onTracker && playing && side === null) ||
    path === "/scan" ||
    path.startsWith("/join/");

  return (
    <TabTournamentProvider>
      <TrackerMenuContext
        value={{
          side,
          select,
          playing,
          play: () => setPlaying(true),
          bottomInset: bottom,
        }}
      >
        <PlayerTabs
          hidden={fullScreen}
          trackerListeners={{ tabPress: () => select(null) }}
        />
      </TrackerMenuContext>
    </TabTournamentProvider>
  );
}
