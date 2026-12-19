import { MountedRead } from "@/lib/mounted-read";
import type { FunctionReturnType } from "convex/server";
import { usePlayerConnection } from "@/lib/player-connection";
import { ConnectionStatus } from "@/components/connection-status";
import { api } from "@paper-pairings/backend/convex/_generated/api";
import { useQuery } from "convex/react";
import { useLocalSearchParams } from "expo-router";
import { Linking, Text, View } from "react-native";
import { Action, ui, RetryBoundary } from "@/components/player/controls";
import { SignInButton } from "@/components/sign-in-button";
import { usePublishTabTournament } from "@/lib/tab-tournament";
import { webConventionUrl } from "@/lib/web-links";
import { EventScreen } from "./tournaments/[code]";

export default function Notice() {
  const { reference } = useLocalSearchParams<{
    reference: string;
  }>();
  const { scope, live, subject } = usePlayerConnection();
  usePublishTabTournament(undefined, !scope || !subject);
  if (!scope || (!live && !subject)) return <ConnectionStatus />;
  if (!subject)
    return (
      <View style={ui.content}>
        <Text style={ui.text}>Sign in to open this notification.</Text>
        <SignInButton />
      </View>
    );
  return (
    <RetryBoundary key={scope + ":" + reference}>
      <Destination reference={reference ?? ""} />
    </RetryBoundary>
  );
}

function Destination(args: { reference: string }) {
  const { live } = usePlayerConnection();
  const target = useQuery(api.push.resolve, live ? args : "skip");
  return (
    <MountedRead value={target} pending={target === undefined}>
      {(read) => <NoticeBody target={read} />}
    </MountedRead>
  );
}

function NoticeBody({
  target,
}: {
  target: FunctionReturnType<typeof api.push.resolve> | undefined;
}) {
  const { live } = usePlayerConnection();
  usePublishTabTournament(undefined, !target);
  if (!target && !live) return <ConnectionStatus />;
  if (target === undefined)
    return <Text style={ui.muted}>Checking access…</Text>;
  if (target) {
    const url = target.convention && webConventionUrl(target.convention.code);
    return (
      <View style={ui.fill}>
        {live && url && (
          <Action
            label="Open convention on the web"
            onPress={() => void Linking.openURL(url)}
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
    <View style={ui.content}>
      <Text accessibilityRole="alert" style={ui.text}>
        This notification is no longer available for this account.
      </Text>
    </View>
  );
}
