import { EventBoundary, EventMessage } from "@/components/event-recovery";
import { usePlayerConnection } from "@/lib/player-connection";
import { ConnectionStatus } from "@/components/connection-status";
import { useAuth } from "@clerk/expo";
import { api } from "@paper-pairings/backend/convex/_generated/api";
import { useViewerAuthGate } from "@paper-pairings/core";
import { useQuery } from "convex/react";
import { useLocalSearchParams } from "expo-router";
import { Alert, Linking, Text, View } from "react-native";
import { Action, ui } from "@/components/player/controls";
import { SignInButton } from "@/components/sign-in-button";
import { UnverifiedViewerShell } from "@/components/unverified-viewer-shell";
import { usePublishTabTournament } from "@/lib/tab-tournament";
import { useAppAuth } from "@/lib/use-app-auth";
import { webConventionUrl } from "@/lib/web-links";
import { EventScreen } from "./tournaments/[code]";

export default function Notice() {
  const { reference } = useLocalSearchParams<{
    reference: string;
  }>();
  const { userId } = useAuth();
  const { scope, live } = usePlayerConnection();
  const gate = useViewerAuthGate(useAppAuth());
  usePublishTabTournament(undefined, gate !== "ready");
  if (!scope || (!live && gate !== "ready"))
    return (
      <EventMessage>
        <ConnectionStatus />
      </EventMessage>
    );
  if (gate === "unverified") return <UnverifiedViewerShell />;
  if (gate === "signedOut")
    return (
      <EventMessage>
        <Text style={ui.text}>Sign in to open this notification.</Text>
        <SignInButton />
      </EventMessage>
    );
  if (gate !== "ready") return <CheckingAccess />;
  return (
    <EventBoundary
      message="Couldn’t open this notification. Check your connection and try again."
      key={scope + userId + ":" + reference}
    >
      <Destination reference={reference ?? ""} />
    </EventBoundary>
  );
}

function Destination(args: { reference: string }) {
  const { live } = usePlayerConnection();
  const target = useQuery(api.push.resolve, args);
  usePublishTabTournament(undefined, !target);
  if (!target && !live)
    return (
      <EventMessage>
        <ConnectionStatus />
      </EventMessage>
    );
  if (target === undefined) return <CheckingAccess />;
  if (target) {
    const url = target.convention && webConventionUrl(target.convention.code);
    return (
      <View style={ui.fill}>
        {live && url && (
          <Action
            label="Open convention on the web"
            onPress={() =>
              void Linking.openURL(url).catch(() =>
                Alert.alert(
                  "Couldn’t open the convention",
                  "Check your browser settings and try again.",
                ),
              )
            }
          />
        )}
        <EventScreen
          key={target.kind}
          code={target.code}
          round={target.kind === "history" ? target.round : undefined}
          expectedMatch={"matchId" in target ? target.matchId : undefined}
        />
      </View>
    );
  }
  return (
    <EventMessage>
      <Text accessibilityRole="alert" style={ui.text}>
        This notification is no longer available for this account.
      </Text>
    </EventMessage>
  );
}

function CheckingAccess() {
  return (
    <EventMessage>
      <Text accessibilityLiveRegion="polite" style={ui.muted}>
        Checking access…
      </Text>
    </EventMessage>
  );
}
