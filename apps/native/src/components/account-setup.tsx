import { useClerk, useUser } from "@clerk/expo";
import { usePlayerNamesForm } from "@paper-pairings/core";
import { useLivePlayerWrite } from "@paper-pairings/core/player-writes";
import { type ReactNode, useEffect } from "react";
import { Alert, BackHandler, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { palette } from "@/lib/palette";
import { usePlayerConnection } from "@/lib/player-connection";
import { Action, ui } from "./player/controls";
import { PlayerNamesFields } from "./player-names-form";

export type OnCover = (covered: boolean) => void;

// A signed-in player who has not chosen their names does so before using the
// app.
export function AccountSetup({ onCover }: { onCover: OnCover }) {
  const { subject } = usePlayerConnection();
  const { user } = useUser();
  const form = usePlayerNamesForm({
    initial: {
      firstName: user?.firstName ?? "",
      lastName: user?.lastName ?? "",
    },
    write: useLivePlayerWrite(subject),
  });
  return (
    <SetupCover
      title="Choose your player name"
      busy={form.busy}
      onCover={onCover}
    >
      <Text style={ui.muted}>You can change these later in settings.</Text>
      <PlayerNamesFields form={form} submitLabel="Continue" />
    </SetupCover>
  );
}

// Covers the navigator rather than opening a Modal, which iOS can drop while
// the sign-in sheet is still closing. The only way past is to finish or sign
// out.
export function SetupCover({
  title,
  busy = false,
  onCover,
  children,
}: {
  title: string;
  busy?: boolean;
  onCover: OnCover;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const { signOut } = useClerk();
  useEffect(() => {
    onCover(true);
    return () => onCover(false);
  }, [onCover]);
  // Android's back button would move the hidden screens underneath.
  useEffect(() => {
    const back = BackHandler.addEventListener("hardwareBackPress", () => true);
    return () => back.remove();
  }, []);
  return (
    <View
      accessibilityViewIsModal
      style={{
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        backgroundColor: palette.background,
        // Above the elevated toasts, which Android draws over later siblings.
        zIndex: 20,
        elevation: 20,
      }}
    >
      <ScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          ui.content,
          {
            paddingTop: insets.top + 24,
            paddingBottom: insets.bottom + 24,
            paddingLeft: insets.left + 16,
            paddingRight: insets.right + 16,
          },
        ]}
      >
        <Text accessibilityRole="header" style={ui.title}>
          {title}
        </Text>
        {children}
        <Action
          label="Sign out"
          disabled={busy}
          onPress={() =>
            void signOut().catch(() =>
              Alert.alert(
                "Couldn’t sign out",
                "Check your connection and try again.",
              ),
            )
          }
        />
      </ScrollView>
    </View>
  );
}
