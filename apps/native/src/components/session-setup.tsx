import { useConvexConnectionState } from "convex/react";
import {
  useEnsureUserRow,
  useLivePlayerWrite,
  useNeedsPlayerNames,
} from "@paper-pairings/core";
import { AccountSetup } from "./account-setup";
import { useEffect, useState } from "react";
import { AppState, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { palette } from "@/lib/palette";
import { usePlayerConnection } from "@/lib/player-connection";
import { Action, RetryBoundary, ui } from "./player/controls";

// The app's sign-in (see @paper-pairings/core useEnsureUserRow): runs once
// Convex verifies the viewer, so the users row exists and the entries an
// organizer enrolled under the account's email can be claimed as the
// home screen loads. No screen gates on its outcome —
// a refusal leaves the list as it would be without a row — but a refusal is
// not silent: an enrolled player whose identity carries no name would
// otherwise see "No active tournaments" with nothing to explain the seat
// they were told they have. The backend's message (written for the user
// when it is one) floats above whichever screen is up, with a retry.
// Rendered after the navigator so it paints over it.
// `onCover` reports when account setup hides the navigator.
export function SessionSetup({
  onCover,
}: {
  onCover: (covered: boolean) => void;
}) {
  const { scope, subject, live } = usePlayerConnection();
  return scope && subject ? (
    <RetryBoundary
      key={scope}
      fallback={(retry) =>
        live && (
          <SetupFailure
            message="Couldn’t check your player account. Some registrations may be missing."
            retry={retry}
          />
        )
      }
    >
      <EnsureUserRow subject={subject} live={live} onCover={onCover} />
    </RetryBoundary>
  ) : null;
}

function EnsureUserRow({
  subject,
  live,
  onCover,
}: {
  subject: string;
  live: boolean;
  onCover: (covered: boolean) => void;
}) {
  const { connectionCount } = useConvexConnectionState();
  const { failure, retry } = useEnsureUserRow(
    useLivePlayerWrite(subject),
    live,
    connectionCount,
  );
  const setupDue = useNeedsPlayerNames();
  useEffect(() => {
    if (!setupDue) return;
    onCover(true);
    return () => onCover(false);
  }, [setupDue, onCover]);
  if (setupDue) return <AccountSetup />;
  return failure && live ? (
    <SetupFailure message={failure} retry={retry} />
  ) : null;
}

// Keep the navigator usable even if the enrollment subscription throws.
function SetupFailure({
  message,
  retry,
}: {
  message: string;
  retry: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    if (!dismissed) return;
    // Show the action again after a foreground return. Only the player
    // can remount the enrollment check and trigger another Claim attempt.
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") setDismissed(false);
    });
    return () => subscription.remove();
  }, [dismissed]);
  if (dismissed) return null;
  return (
    <ScrollView
      style={{
        position: "absolute",
        top: insets.top + 8,
        left: insets.left + 16,
        right: insets.right + 16,
        maxHeight: "60%",
        backgroundColor: palette.card,
        borderRadius: 12,
        borderColor: palette.border,
        borderWidth: 1,
        elevation: 6,
      }}
      contentContainerStyle={ui.content}
    >
      <Text accessibilityRole="alert" style={ui.error}>
        {message}
      </Text>
      <View style={ui.row}>
        <Action primary label="Retry account setup" onPress={retry} />
        <Action label="Dismiss" onPress={() => setDismissed(true)} />
      </View>
    </ScrollView>
  );
}
