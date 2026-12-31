import plugins, { type ConfigPlugin } from "expo/config-plugins";

// Let React Native reflow the existing screen on a font size change.
// Recreating MainActivity can mount a second ClerkProvider before the
// old one unmounts and loses the player's in-memory draft.
export const withAndroidFontScale: ConfigPlugin = (config) =>
  plugins.withAndroidManifest(config, (manifest) => {
    const activity = plugins.AndroidConfig.Manifest.getMainActivityOrThrow(
      manifest.modResults,
    );
    const changes = new Set(activity.$["android:configChanges"]?.split("|"));
    changes.add("fontScale");
    activity.$["android:configChanges"] = [...changes].join("|");
    return manifest;
  });
