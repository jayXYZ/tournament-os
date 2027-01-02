import { usePathname } from "expo-router";
import { useCallback, useMemo, useState } from "react";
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
  // The route changes on every navigation. Keep the value, so the hidden
  // tracker renders only when something it shows has changed.
  const play = useCallback(() => setPlaying(true), []);
  const menu = useMemo(
    () => ({ side, select, playing, play, bottomInset: bottom }),
    [side, playing, play, bottom],
  );
  const fullScreen =
    (onTracker && playing && side === null) ||
    path === "/scan" ||
    path.startsWith("/join/");

  return (
    <TabTournamentProvider>
      <TrackerMenuContext value={menu}>
        <PlayerTabs
          hidden={fullScreen}
          trackerListeners={{ tabPress: () => select(null) }}
        />
      </TrackerMenuContext>
    </TabTournamentProvider>
  );
}
