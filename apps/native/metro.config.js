// getSentryExpoConfig extends expo/metro-config's getDefaultConfig with the
// serializer Sentry needs to attach debug IDs for source-map symbolication.
// Expo's default config detects the monorepo on its own: it watches every
// workspace package and resolves from the app's node_modules, then the root's.
const { getSentryExpoConfig } = require("@sentry/react-native/metro");

// Set by scripts/testflight.mjs. By now `eas update` has loaded its variables.
if (process.env.TESTFLIGHT_UPDATE)
  require("./scripts/build-environment.ts").validateBuildEnvironment();

module.exports = getSentryExpoConfig(__dirname, {
  includeWebReplay: false,
  includeWebFeedback: false,
});
