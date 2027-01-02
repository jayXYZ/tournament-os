import { usePlayerConnection } from "@/lib/player-connection";
import { ConnectionStatus } from "@/components/connection-status";
import { Action, RetryBoundary, ui } from "@/components/player/controls";
import { formatVenue } from "@paper-pairings/shared";
import { formatEventStart } from "@/lib/format";
import { useMyTournaments, useViewerAuthGate } from "@paper-pairings/core";
import type { FunctionReturnType } from "convex/server";
import type { api } from "@paper-pairings/backend/convex/_generated/api";
import { useRouter } from "expo-router";
import { memo, useCallback } from "react";
import { ControlSymbol } from "@/components/control-symbol";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Badge } from "@/components/badge";
import { Arriving, BrandLockup } from "@/components/brand-lockup";
import { BrandMark } from "@/components/brand-mark";
import { Button } from "@/components/button";
import { SignInButton } from "@/components/sign-in-button";
import { UnverifiedViewerActions } from "@/components/unverified-viewer-actions";
import { palette } from "@/lib/palette";
import { usePublishTabTournament } from "@/lib/tab-tournament";
import { useTabScrollInset } from "@/lib/tab-spacing";
import { useAppAuth } from "@/lib/use-app-auth";

export default function HomeScreen() {
  usePublishTabTournament();
  const { live, session, status } = usePlayerConnection();
  return (
    <SafeAreaView style={styles.container} edges={["top", "left", "right"]}>
      {!live && <ConnectionStatus />}
      {/* Mount while the server is still confirming the session, so the list
          loads alongside that check. It draws nothing until live. */}
      {(live || (session !== null && status === "checking")) && (
        <RetryBoundary key={session} hideFallback={!live}>
          <HomeContent live={live} />
        </RetryBoundary>
      )}
    </SafeAreaView>
  );
}

function HomeContent({ live }: { live: boolean }) {
  // The shared viewer auth gate (see @paper-pairings/core auth-readiness.ts):
  // the list below reads authed queries, so it mounts only once Convex has
  // verified the viewer, and every other state gets its own screen.
  const tabInset = useTabScrollInset();
  const viewer = useViewerAuthGate(useAppAuth());
  const router = useRouter();

  if (!live && viewer !== "ready") return null;

  if (viewer === "pending") {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={palette.mutedForeground} />
      </View>
    );
  }

  // Signed out, or a Clerk session with pending tasks, which Clerk reports
  // as signed out and AuthView completes (see SignInButton).
  if (viewer === "signedOut") {
    return (
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[styles.signedOut, { paddingBottom: tabInset }]}
      >
        {/* As wide as the lockup, so the button lines up with its edges. */}
        <View style={styles.signIn}>
          <BrandLockup />
          <Arriving from={0.8} to={1} y={16}>
            <SignInButton />
          </Arriving>
        </View>
      </ScrollView>
    );
  }

  // Clerk has a user Convex could not verify (see ViewerAuthGate): restart
  // the handshake or sign out, never the sign-in sheet.
  if (viewer === "unverified") {
    return (
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[styles.signedOut, { paddingBottom: tabInset }]}
      >
        <BrandLockup />
        <Text style={styles.unverifiedTitle}>
          {"We couldn't verify your account"}
        </Text>
        <Text style={styles.tagline}>
          {
            "You're signed in, but the server couldn't confirm your session. Try again, or sign out and sign back in."
          }
        </Text>
        <UnverifiedViewerActions />
      </ScrollView>
    );
  }

  // navigate, not push: a fast double tap would stack a second scanner.
  const openScanner = () => router.navigate("/scan");

  const header = (
    <View style={styles.header}>
      <BrandMark size={36} />
      <View style={styles.headerText}>
        <Text
          accessibilityRole="header"
          adjustsFontSizeToFit
          maxFontSizeMultiplier={1.35}
          numberOfLines={2}
          style={styles.greeting}
        >
          Your tournaments
        </Text>
        <Text style={styles.subtitle} adjustsFontSizeToFit numberOfLines={2}>
          Active registrations
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Scan a QR code"
        hitSlop={8}
        onPress={openScanner}
        style={({ pressed }) => [styles.scanButton, pressed && styles.pressed]}
      >
        {/* SF Symbols on iOS, Material Symbols on Android; the label
              covers any platform with neither. */}
        <ControlSymbol
          name={{ ios: "qrcode.viewfinder", android: "qr_code_scanner" }}
          size={22}
          tintColor={palette.foreground}
          fallback={<Text style={styles.scanFallback}>Scan</Text>}
        />
      </Pressable>
    </View>
  );
  return (
    <RetryBoundary
      hideFallback={!live}
      fallback={(retry) => (
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ paddingBottom: tabInset }}
        >
          {header}
          <View style={ui.content}>
            <Text accessibilityRole="alert" style={ui.error}>
              Couldn’t load your tournaments. You can still scan an event code.
            </Text>
            <Action label="Retry" onPress={retry} />
          </View>
        </ScrollView>
      )}
    >
      {live && header}
      <TournamentList live={live} openScanner={openScanner} />
    </RetryBoundary>
  );
}

type Registered = FunctionReturnType<
  typeof api.tournaments.registrations.listMyTournaments
>["page"][number];
const registeredKey = (item: Registered) => item.tournament._id;

const TournamentCard = memo(function TournamentCard({
  item,
  open,
}: {
  item: Registered;
  open: (code: string) => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      onPress={() => open(item.tournament.publicCode)}
    >
      <Text style={styles.cardTitle}>{item.tournament.name}</Text>
      <Text style={styles.cardOrg}>{formatEventStart(item.tournament)}</Text>
      {item.tournament.venue && (
        <Text style={styles.cardOrg}>{formatVenue(item.tournament.venue)}</Text>
      )}
      {item.organizationName ? (
        <Text style={styles.cardOrg}>{item.organizationName}</Text>
      ) : null}
      {item.organizerReviewed ? null : (
        <Text style={styles.cardOrg}>Unreviewed organizer</Text>
      )}
      <Badge tone="outline" style={styles.cardStatus}>
        {item.suspended
          ? "Suspended"
          : item.tournament.lifecycle === "in_progress"
            ? "In progress"
            : "Upcoming"}
      </Badge>
    </Pressable>
  );
});

function TournamentList({
  live,
  openScanner,
}: {
  live: boolean;
  openScanner: () => void;
}) {
  const tabInset = useTabScrollInset();
  const router = useRouter();
  const { results: tournaments, status, loadMore } = useMyTournaments();
  const open = useCallback(
    (code: string) =>
      // Routes carry the public code, not the Convex id, so links
      // are interchangeable with the web app's player pages.
      router.push({ pathname: "/tournaments/[code]", params: { code } }),
    [router],
  );
  const renderCard = useCallback(
    ({ item }: { item: Registered }) => (
      <TournamentCard item={item} open={open} />
    ),
    [open],
  );
  if (!live) return null;
  return status === "LoadingFirstPage" ? (
    <View style={styles.centered}>
      <ActivityIndicator
        accessibilityLabel="Loading tournaments"
        color={palette.mutedForeground}
      />
    </View>
  ) : (
    <FlatList
      contentInsetAdjustmentBehavior="automatic"
      data={tournaments}
      keyExtractor={registeredKey}
      contentContainerStyle={[styles.list, { paddingBottom: 24 + tabInset }]}
      ListFooterComponent={
        status === "CanLoadMore" ? (
          <Button label="Load more tournaments" onPress={loadMore} />
        ) : status === "LoadingMore" ? (
          <ActivityIndicator
            accessibilityLabel="Loading more tournaments"
            color={palette.mutedForeground}
          />
        ) : undefined
      }
      ListEmptyComponent={
        status === "Exhausted" ? (
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>No active tournaments</Text>
            <Text style={styles.emptyBody}>
              When you register for an event it’ll show up here.
            </Text>
            <Button
              label="Scan a QR code to join"
              onPress={openScanner}
              style={styles.emptyAction}
            />
          </View>
        ) : status === "CanLoadMore" ? (
          <Text style={styles.emptyBody}>
            No active tournaments found so far. Load more to keep looking.
          </Text>
        ) : undefined
      }
      renderItem={renderCard}
    />
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: palette.background,
  },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: palette.background,
  },
  signedOut: {
    flexGrow: 1,
    justifyContent: "center",
    paddingHorizontal: 24,
    gap: 12,
  },
  tagline: {
    color: palette.mutedForeground,
    fontSize: 16,
    textAlign: "center",
    marginBottom: 12,
  },
  signIn: {
    alignSelf: "center",
    gap: 12,
  },
  unverifiedTitle: {
    color: palette.foreground,
    fontSize: 22,
    fontWeight: "700",
    textAlign: "center",
  },
  pressed: { opacity: 0.8 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 16,
  },
  headerText: {
    flex: 1,
  },
  scanButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: palette.inputMuted,
    borderWidth: 1,
    borderColor: palette.border,
  },
  scanFallback: {
    color: palette.foreground,
    fontSize: 12,
    fontWeight: "600",
  },
  greeting: {
    color: palette.foreground,
    fontSize: 24,
    fontWeight: "700",
  },
  subtitle: {
    color: palette.mutedForeground,
    fontSize: 14,
    marginTop: 2,
  },
  list: {
    paddingHorizontal: 20,
    gap: 12,
  },
  card: {
    backgroundColor: palette.card,
    borderRadius: 14,
    padding: 16,
    gap: 4,
  },
  cardTitle: {
    color: palette.foreground,
    fontSize: 17,
    fontWeight: "600",
  },
  cardOrg: {
    color: palette.mutedForeground,
    fontSize: 14,
  },
  cardStatus: { marginTop: 6 },
  empty: {
    alignItems: "center",
    paddingTop: 80,
    paddingHorizontal: 24,
    gap: 8,
  },
  emptyTitle: {
    color: palette.foreground,
    fontSize: 18,
    fontWeight: "600",
  },
  emptyBody: {
    color: palette.mutedForeground,
    fontSize: 14,
    textAlign: "center",
  },
  emptyAction: { marginTop: 16, alignSelf: "stretch" },
});
