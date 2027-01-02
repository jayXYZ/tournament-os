// getSentryExpoConfig extends expo/metro-config's getDefaultConfig with the
// serializer Sentry needs to attach debug IDs for source-map symbolication.
// Expo's default config detects the monorepo on its own: it watches every
// workspace package and resolves from the app's node_modules, then the root's.
const { globSync } = require("node:fs");
const { dirname, join } = require("node:path");
const { getSentryExpoConfig } = require("@sentry/react-native/metro");

// Set by scripts/testflight.mjs. By now `eas update` has loaded its variables.
if (process.env.TESTFLIGHT_UPDATE)
  require("./scripts/build-environment.ts").validateBuildEnvironment();

const config = getSentryExpoConfig(__dirname, {
  includeWebReplay: false,
  includeWebFeedback: false,
});

// Evaluate a module when its first export is used, not when its importer
// loads. Expo leaves this off. Side-effect imports still run in order.
// Gesture Handler keeps its own imports eager once something uses it. Its
// Android root view crashes if it mounts before the package's native module
// has loaded, and only an unrelated import loads that module.
const gestureHandler = dirname(
  require.resolve("react-native-gesture-handler/package.json"),
);
const blockList = Object.fromEntries(
  globSync("src/**/*.{ts,tsx}", { cwd: gestureHandler }).map((file) => [
    join(gestureHandler, file),
    true,
  ]),
);
config.transformer.getTransformOptions = async () => ({
  transform: { experimentalImportSupport: true, inlineRequires: { blockList } },
});

// Android draws icons from a small subset font (see control-symbol.android.tsx).
// expo-router requires expo-symbols whenever it is installed, which would add
// the full 977 kB Material Symbols font to the Android bundle.
// Sentry's resolver is already in place, so pass everything else on to it.
const { resolveRequest } = config.resolver;
config.resolver.resolveRequest = (context, name, platform) =>
  platform === "android" && name === "expo-symbols"
    ? { type: "empty" }
    : resolveRequest(context, name, platform);

module.exports = config;
