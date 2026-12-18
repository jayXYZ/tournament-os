import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { ScrollView, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { palette } from "@/lib/palette";
import { usePublishTabTournament } from "@/lib/tab-tournament";
import { Action, RetryBoundary, ui } from "./player/controls";

// These routes already have a stack header. Dismiss the scanner too, even
// when the failed destination was reached through a typed code.
export function BackToTournaments() {
  const router = useRouter();
  return (
    <Action label="Back to tournaments" onPress={() => router.dismissTo("/")} />
  );
}

export function EventMessage({ children }: { children: ReactNode }) {
  return (
    <SafeAreaView
      edges={["left", "right", "bottom"]}
      style={[ui.fill, { backgroundColor: palette.background }]}
    >
      <ScrollView
        contentContainerStyle={[
          ui.content,
          { flexGrow: 1, justifyContent: "center" },
        ]}
      >
        {children}
        <BackToTournaments />
      </ScrollView>
    </SafeAreaView>
  );
}

function FailedRead({
  message,
  retry,
}: {
  message: string;
  retry: () => void;
}) {
  // A thrown access query unmounts the publisher before it can clear the
  // event used by Life Tracker and Settings.
  usePublishTabTournament();
  return (
    <EventMessage>
      <Text accessibilityRole="alert" style={ui.text}>
        {message}
      </Text>
      <Action label="Retry" onPress={retry} primary />
    </EventMessage>
  );
}

export function EventBoundary({
  children,
  message,
}: {
  children: ReactNode;
  message: string;
}) {
  return (
    <RetryBoundary
      fallback={(retry) => <FailedRead message={message} retry={retry} />}
    >
      {children}
    </RetryBoundary>
  );
}
