import { PlayerConnectionProvider } from "@/lib/player-connection";
import { NotificationBridge } from "@/components/notification-bridge";
import { ClerkProvider, useAuth } from "@clerk/expo";
import { tokenCache } from "@clerk/expo/token-cache";
import { ConvexClerkAuthProvider } from "@paper-pairings/core";
import * as Sentry from "@sentry/react-native";
import { DarkTheme, Stack, ThemeProvider } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import * as SystemUI from "expo-system-ui";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { BootScreen } from "@/components/boot-screen";
import { SessionSetup } from "@/components/session-setup";

import { ArrivalProvider, BootingProvider, useBoot } from "@/lib/booting";
import { convex } from "@/lib/convex";
import { palette } from "@/lib/palette";
import { useNumeralFont } from "@/lib/typography";

// No-ops when EXPO_PUBLIC_SENTRY_DSN is unset (local dev without monitoring).
const sentryDsn = process.env.EXPO_PUBLIC_SENTRY_DSN;

if (sentryDsn) {
  Sentry.init({
    dsn: sentryDsn,
    // Errors are always sent. This covers performance traces only.
    tracesSampleRate: 0.1,
  });
}

// react-native-screens paints each native screen container with the navigation
// theme's `colors.background`. expo-router defaults to the light theme (white),
// which is what's exposed during swipe-back and in the seam between screens
// mid-transition — above the window (so SystemUI can't reach it) and outside
// each screen's content (so contentStyle can't reach it).
const navigationTheme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    primary: palette.primary,
    background: palette.background,
    card: palette.background,
    text: palette.foreground,
    border: palette.border,
    notification: palette.destructive,
  },
};

// Keep the main navigator under development session links.
export const unstable_settings = { anchor: "(tabs)" };

const envPublishableKey = process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY;

if (!envPublishableKey) {
  throw new Error(
    "Missing EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY. Copy apps/native/.env.example to .env.local and fill it in.",
  );
}

// Captured into a narrowed const so the type stays `string` inside the
// component closure (TS widens the guarded module-level binding back to
// `string | undefined` across closures).
const publishableKey: string = envPublishableKey;

// Keep the native splash up until BootScreen has drawn the same mark.
// expo-router's sitemap renders without this layout, so never hold it longer
// than BootScreen would.
void SplashScreen.preventAutoHideAsync();
setTimeout(SplashScreen.hide, 8000);

function RootLayout() {
  const [covered, setCovered] = useState(false);
  const boot = useBoot();
  // Starts the scoreboard's numeral face loading at launch (see
  // lib/typography.ts). Nothing here waits on it: auth, Convex, and the
  // first screen mount right away under BootScreen. The scoreboard picks the
  // face up itself once it is registered.
  useNumeralFont();

  // Paints the native root window background at runtime. The window sits below
  // React Navigation entirely, so it's what shows through during swipe-back and
  // in the seam between screens mid-transition. `app.config.ts`'s backgroundColor
  // covers the same surface but only after a native rebuild; this applies on a
  // JS reload too.
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(palette.background);
  }, []);

  return (
    <ClerkProvider publishableKey={publishableKey} tokenCache={tokenCache}>
      <ConvexClerkAuthProvider client={convex} useAuth={useAuth}>
        <PlayerConnectionProvider>
          {/* Screen readers would otherwise reach the screens behind boot or
              setup. On iOS setup is modal, which already hides them. Without
              collapsable, Android drops and recreates this view as the prop
              changes, detaching every screen. */}
          <View
            collapsable={false}
            style={{ flex: 1 }}
            accessibilityElementsHidden={boot.booting}
            importantForAccessibility={
              covered || boot.booting ? "no-hide-descendants" : "auto"
            }
          >
            <ThemeProvider value={navigationTheme}>
              <StatusBar style="light" />
              <BootingProvider value={boot.booting}>
                <ArrivalProvider value={boot.arrival}>
                  <Stack screenOptions={{ headerShown: false }}>
                    <Stack.Screen name="(tabs)" />
                  </Stack>
                </ArrivalProvider>
              </BootingProvider>
              <NotificationBridge />
            </ThemeProvider>
          </View>
          {boot.needed && (
            <BootScreen arrival={boot.arrival} onDone={boot.finish} />
          )}
          <SessionSetup onCover={setCovered} />
        </PlayerConnectionProvider>
      </ConvexClerkAuthProvider>
    </ClerkProvider>
  );
}

export default sentryDsn ? Sentry.wrap(RootLayout) : RootLayout;
