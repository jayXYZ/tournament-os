import type { ConfigContext, ExpoConfig } from "expo/config";

// Spelled with its extension: Expo evaluates this file through Node's own
// module loader, which only resolves TypeScript imports when the `.ts` is
// explicit.
import { palette } from "./src/lib/palette.ts";
// Native changes belong in `plugins/`. The runtime fingerprint hashes those
// files but not this one, so an inline change would go unnoticed.
import { withAndroidFontScale } from "./plugins/with-android-font-scale.ts";
import { withConvexMutations } from "./plugins/with-convex-mutations.ts";
import { withPodDeploymentFloor } from "./plugins/with-pod-deployment-floor.ts";
import { validateBuildEnvironment } from "./scripts/build-environment.ts";

// Typed so the window, splash, and adaptive-icon backgrounds share the
// palette's `background` instead of restating the hex in three places.
const config: ExpoConfig = {
  name: "Paper Pairings",
  slug: "paper-pairings-native",
  version: "0.1.0",
  // Over-the-air updates reach only builds with the same native code.
  // Everything this config reads must therefore resolve the same way on the
  // EAS worker and in `scripts/testflight.mjs`; see docs/testflight.md.
  runtimeVersion: { policy: "fingerprint" },
  orientation: "portrait",
  icon: "./assets/images/icon.png",
  scheme: "paperpairings",
  userInterfaceStyle: "dark",
  backgroundColor: palette.background,
  ios: {
    icon: "./assets/expo.icon",
    bundleIdentifier: "com.paperpairings.app",
    // The app only uses encryption that Apple exempts, such as HTTPS. Without
    // this, `eas build` asks, saves the answer to app.json and crashes because
    // this `ios` block replaces that one.
    infoPlist: { ITSAppUsesNonExemptEncryption: false },
  },
  android: {
    googleServicesFile: process.env.GOOGLE_SERVICES_FILE,
    package: "com.paperpairings.app",
    adaptiveIcon: {
      backgroundColor: palette.background,
      foregroundImage: "./assets/images/android-icon-foreground.png",
      backgroundImage: "./assets/images/android-icon-background.png",
      monochromeImage: "./assets/images/android-icon-monochrome.png",
    },
    predictiveBackGestureEnabled: false,
  },
  plugins: [
    "expo-router",
    [
      "expo-notifications",
      {
        defaultChannel: "tournaments",
        mode:
          process.env.EXPO_PUBLIC_PUSH_ENVIRONMENT === "production"
            ? "production"
            : "development",
      },
    ],
    [
      "expo-splash-screen",
      {
        image: "./assets/images/splash-icon.png",
        imageWidth: 120,
        backgroundColor: palette.background,
      },
    ],
    "expo-secure-store",
    "@clerk/expo",
    [
      "@sentry/react-native",
      // Keyed on the plain-text project name. The token is an EAS secret
      // that `eas update` cannot read, which would change the fingerprint.
      { disableAutoUpload: !process.env.SENTRY_PROJECT },
    ],
    "expo-web-browser",
    "expo-image",
    // The scanner (src/app/scan.tsx) only reads QR codes, so the
    // microphone permission stays out of Info.plist and the Android
    // manifest; `android.permission.CAMERA` is always added.
    [
      "expo-camera",
      {
        cameraPermission:
          "Paper Pairings uses the camera to scan tournament QR codes.",
        microphonePermission: false,
        recordAudioAndroid: false,
      },
    ],
  ],
  experiments: {
    typedRoutes: true,
    reactCompiler: false,
  },
};

// Inherit the iOS and Android platform list from app.json.
export default ({ config: base }: ConfigContext) => {
  if (
    ["preview", "testflight", "production"].includes(
      process.env.EAS_BUILD_PROFILE ?? "",
    )
  )
    validateBuildEnvironment();
  // The CLI resolves the project before fetching remote variables.
  // Allow a separate development project without changing the release link.
  const projectId =
    process.env.EAS_BUILD_PROJECT_ID ||
    process.env.EXPO_PUBLIC_EAS_PROJECT_ID ||
    base.extra?.eas?.projectId;
  return withConvexMutations(
    withAndroidFontScale(
      withPodDeploymentFloor({
        ...base,
        ...config,
        owner:
          projectId === base.extra?.eas?.projectId ? base.owner : undefined,
        extra: { ...base.extra, eas: { projectId } },
        updates: { url: `https://u.expo.dev/${projectId}` },
      }),
    ),
  );
};
