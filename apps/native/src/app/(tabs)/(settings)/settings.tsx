import { AccountSheet } from "@/components/account-sheet";
import { usePlayerConnection } from "@/lib/player-connection";
import { ConnectionStatus } from "@/components/connection-status";
import { useClerk, useUser } from "@clerk/expo";
import { UserProfileView } from "@clerk/expo/native-components";
import Constants from "expo-constants";
import { useRouter } from "expo-router";
import { SymbolView, type SymbolViewProps } from "expo-symbols";
import { useState } from "react";
import {
  Alert,
  Image,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Action, ui } from "@/components/player/controls";
import { SignInButton } from "@/components/sign-in-button";
import { contentWidth } from "@/lib/content-width";
import { palette } from "@/lib/palette";
import { useTabTournament } from "@/lib/tab-tournament";
import { useTabScrollInset } from "@/lib/tab-spacing";

export default function SettingsScreen() {
  const tabInset = useTabScrollInset();
  const router = useRouter();
  const code = useTabTournament();
  const { live, scope, subject, status } = usePlayerConnection();
  // A connected same-session refresh must not interrupt Clerk's email
  // verification sheet when the player returns from their mail app.
  const keepProfile =
    Platform.OS === "ios" && scope && subject && status === "checking";
  const version = Constants.expoConfig?.version;

  return (
    <SafeAreaView style={ui.fill} edges={["top", "left", "right"]}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[
          styles.content,
          { paddingBottom: 18 + tabInset },
        ]}
      >
        <Text accessibilityRole="header" style={styles.title}>
          Settings
        </Text>
        {!live && <ConnectionStatus />}
        {(live || keepProfile) &&
          (subject ? <AccountButton key={scope} /> : <SignInButton />)}
        <View style={styles.group}>
          {live && !!subject && (
            <>
              <SettingsRow
                title="Player name"
                icon={{ ios: "person.text.rectangle.fill", android: "badge" }}
                color={palette.lifeTopBackground}
                onPress={() => router.navigate("/player-name")}
              />
              <View style={styles.divider} />
            </>
          )}
          {live && (
            <SettingsRow
              title="Notifications"
              icon={{ ios: "bell.fill", android: "notifications" }}
              color={palette.lifeBottomBackground}
              onPress={() =>
                router.navigate({
                  pathname: "/notifications",
                  params: { scope: "account" },
                })
              }
            />
          )}
          {live && !!code && (
            <>
              <View style={styles.divider} />
              <SettingsRow
                title="Event notifications"
                icon={{ ios: "trophy.fill", android: "trophy" }}
                color={palette.lifeTopBackground}
                onPress={() =>
                  router.navigate({
                    pathname: "/notifications",
                    params: { scope: "event", code },
                  })
                }
              />
            </>
          )}
          <View style={styles.divider} />
          <SettingsRow
            title="Device permissions"
            icon={{ ios: "hand.raised.fill", android: "privacy_tip" }}
            color={palette.secondary}
            external
            onPress={() =>
              void Linking.openSettings().catch(() =>
                Alert.alert(
                  "Couldn’t open settings",
                  "Open Paper Pairings in your phone’s settings to manage permissions.",
                ),
              )
            }
          />
        </View>
        {!!version && (
          <Text style={styles.version}>Paper Pairings · {version}</Text>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function AccountButton() {
  const { live } = usePlayerConnection();
  const { user } = useUser();
  const { signOut } = useClerk();
  const [open, setOpen] = useState(false);
  if (!user) return null;

  const name = user.fullName || user.username || "Your account";
  const label =
    Platform.OS === "android" ? "Account details" : "Manage account";
  const close = () => setOpen(false);
  function signOutAccount() {
    close();
    void signOut().catch(() =>
      Alert.alert("Couldn’t sign out", "Check your connection and try again."),
    );
  }

  return (
    <>
      {live && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}, ${name}`}
          onPress={() => setOpen(true)}
          style={({ pressed }) => [
            styles.group,
            styles.row,
            styles.account,
            pressed && styles.pressed,
          ]}
        >
          <Image source={{ uri: user.imageUrl }} style={styles.avatar} />
          <View style={ui.fill}>
            <Text style={ui.title}>{name}</Text>
            <Text style={ui.muted}>{label}</Text>
          </View>
          <Accessory />
        </Pressable>
      )}
      {/* Keep Android details scoped to the verified account until the new
          native profile is verified across sign-out and account switching. */}
      {Platform.OS === "android" ? (
        <Modal visible={open} transparent onRequestClose={close}>
          <ScrollView contentContainerStyle={styles.dialog}>
            <View style={ui.card}>
              <Text accessibilityRole="header" style={ui.title}>
                {name}
              </Text>
              {user.primaryEmailAddress && (
                <Text style={ui.text}>
                  {user.primaryEmailAddress.emailAddress}
                </Text>
              )}
              <Action label="Close" onPress={close} />
              <Action label="Sign out" danger onPress={signOutAccount} />
            </View>
          </ScrollView>
        </Modal>
      ) : (
        open && (
          <AccountSheet close={close}>
            <UserProfileView style={ui.fill} onDismiss={close} />
          </AccountSheet>
        )
      )}
    </>
  );
}

function SettingsRow({
  title,
  icon,
  color,
  onPress,
  external,
}: {
  title: string;
  icon: SymbolViewProps["name"];
  color: string;
  onPress: () => void;
  external?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={external ? "Opens system settings" : undefined}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={[styles.icon, { backgroundColor: color }]}>
        <SymbolView name={icon} size={18} tintColor={palette.foreground} />
      </View>
      <Text style={[ui.fill, styles.label]}>{title}</Text>
      <Accessory external={external} />
    </Pressable>
  );
}

function Accessory({ external }: { external?: boolean }) {
  return (
    <SymbolView
      name={
        external
          ? { ios: "arrow.up.right", android: "open_in_new" }
          : { ios: "chevron.forward", android: "chevron_right" }
      }
      size={16}
      weight="semibold"
      tintColor={palette.mutedForeground}
    />
  );
}

const styles = StyleSheet.create({
  content: { ...contentWidth, padding: 18, gap: 24 },
  title: { color: palette.foreground, fontSize: 34, fontWeight: "700" },
  group: {
    backgroundColor: palette.card,
    borderRadius: 18,
    overflow: "hidden",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingHorizontal: 16,
    paddingVertical: 13,
  },
  dialog: {
    flexGrow: 1,
    justifyContent: "center",
    padding: 24,
    backgroundColor: "rgba(0, 0, 0, 0.6)",
  },
  account: { paddingVertical: 18 },
  avatar: {
    height: 56,
    width: 56,
    borderRadius: 28,
    backgroundColor: palette.secondary,
  },
  pressed: { backgroundColor: palette.secondary },
  icon: {
    height: 32,
    width: 32,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  label: { color: palette.foreground, fontSize: 17 },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 62,
    backgroundColor: palette.border,
  },
  version: {
    fontSize: 13,
    textAlign: "center",
    color: palette.mutedForeground,
  },
});
