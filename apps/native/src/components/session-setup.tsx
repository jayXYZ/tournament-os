import { useConvexConnectionState } from "convex/react";
import { useEnsureUserRow, useNeedsPlayerNames } from "@paper-pairings/core";
import { useLivePlayerWrite } from "@paper-pairings/core/player-writes";
import { AccountSetup, type OnCover, SetupCover } from "./account-setup";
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
export function SessionSetup({ onCover }: { onCover: OnCover }) {
  const { scope, subject, live } = usePlayerConnection();
  return scope && subject ? (
    <SessionChecks
      key={scope}
      subject={subject}
      live={live}
      onCover={onCover}
    />
  ) : null;
}

const LOAD_FAILED = "Couldn’t load your account";

// Separate boundaries: a failed enrollment check can be dismissed, and must
// not take account setup down with it. A player could then register under
// the provider's name before choosing how to be listed.
function SessionChecks({
  subject,
  live,
  onCover,
}: {
  subject: string;
  live: boolean;
  onCover: OnCover;
}) {
  const [covered, setCovered] = useState(false);
  const [named, setNamed] = useState(false);
  // Counts "Try again" presses. Any press restarts both checks.
  const [retries, setRetries] = useState(0);
  useEffect(() => {
    if (!covered) return;
    onCover(true);
    return () => onCover(false);
  }, [covered, onCover]);
  return (
    <>
      <RetryBoundary
        key={retries}
        fallback={(retry) =>
          live &&
          !covered && (
            <SetupFailure
              message="Couldn’t check your player account. Some registrations may be missing."
              retry={retry}
            />
          )
        }
      >
        <EnsureUserRow subject={subject} live={live} />
      </RetryBoundary>
      <RetryBoundary
        // A player already known to have names keeps the app.
        fallback={(retry) =>
          !named && (
            <SetupCover title={LOAD_FAILED} onCover={setCovered}>
              <Text accessibilityRole="alert" style={ui.error}>
                Check your connection and try again.
              </Text>
              <Action
                primary
                label="Try again"
                onPress={() => {
                  setRetries((count) => count + 1);
                  retry();
                }}
              />
            </SetupCover>
          )
        }
      >
        <NamesCheck
          retrying={retries > 0}
          onNamed={setNamed}
          onCover={setCovered}
        />
      </RetryBoundary>
    </>
  );
}

function NamesCheck({
  retrying,
  onNamed,
  onCover,
}: {
  retrying: boolean;
  onNamed: (named: boolean) => void;
  onCover: OnCover;
}) {
  const setupDue = useNeedsPlayerNames();
  useEffect(() => {
    if (setupDue === false) onNamed(true);
  }, [setupDue, onNamed]);
  if (setupDue) return <AccountSetup onCover={onCover} />;
  // After a failure the app stays covered until the check answers.
  return setupDue === undefined && retrying ? (
    <SetupCover title={LOAD_FAILED} onCover={onCover}>
      <Text accessibilityLiveRegion="polite" style={ui.muted}>
        Trying again…
      </Text>
    </SetupCover>
  ) : null;
}

function EnsureUserRow({ subject, live }: { subject: string; live: boolean }) {
  const { connectionCount } = useConvexConnectionState();
  const { failure, retry } = useEnsureUserRow(
    useLivePlayerWrite(subject),
    live,
    connectionCount,
  );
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
