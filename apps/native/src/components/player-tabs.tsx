import { NativeTabs } from "expo-router/unstable-native-tabs";
import swords from "../../assets/images/tabIcons/swords.png";
import { palette } from "@/lib/palette";
import type { PlayerTabsProps } from "@/lib/tracker-menu";

export function PlayerTabs({ hidden, trackerListeners }: PlayerTabsProps) {
  return (
    <NativeTabs
      hidden={hidden}
      backBehavior="history"
      tintColor={palette.primary}
    >
      <NativeTabs.Trigger
        name="(home)"
        accessibilityLabel="Tournament"
        disablePopToTop
      >
        <NativeTabs.Trigger.Icon src={swords} renderingMode="template" />
        <NativeTabs.Trigger.Label hidden />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger
        name="life-tracker"
        accessibilityLabel="Life tracker"
        listeners={trackerListeners}
        disableScrollToTop
        disableAutomaticContentInsets
      >
        <NativeTabs.Trigger.Icon
          sf={{ default: "heart", selected: "heart.fill" }}
          md="favorite"
        />
        <NativeTabs.Trigger.Label hidden />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(settings)" accessibilityLabel="Settings">
        <NativeTabs.Trigger.Icon
          sf={{ default: "gearshape", selected: "gearshape.fill" }}
          md="settings"
        />
        <NativeTabs.Trigger.Label hidden />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
