import { MountedRead } from "@/lib/mounted-read";
import { EventAccess } from "@/components/event-access";
import { usePlayerConnection } from "@/lib/player-connection";
import { ConnectionStatus } from "@/components/connection-status";
import { EventBoundary, EventMessage } from "@/components/event-recovery";
import { ui } from "@/components/player/controls";
import { useAuth } from "@clerk/expo";
import { useJoinCode, useSeriesPage } from "@paper-pairings/core";
import type {
  JoinCodeResolution,
  PlayerTournamentAccess,
  PlayerRegistration,
} from "@paper-pairings/core";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { useEffect } from "react";
import { ActivityIndicator, Text } from "react-native";

import { JoinEventView } from "@/components/join-event-view";
import { SeriesView } from "@/components/series-view";
import { SignInButton } from "@/components/sign-in-button";
import { UnverifiedViewerShell } from "@/components/unverified-viewer-shell";
import { palette } from "@/lib/palette";
import { useAppAuth } from "@/lib/use-app-auth";

// /join/<code>: where a scanned Join QR, a shared join link, or a typed code
// lands (CONTEXT.md "Join QR"). The path matches the web's, so universal
// links can route here later without a rewrite. The code is either kind —
// an event's Public Code or a private event's Invite Link code — and the
// server tells them apart; this screen never says which kind a bad code was.
export default function JoinScreen() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const { scope } = usePlayerConnection();
  return scope ? (
    <EventBoundary
      key={JSON.stringify([scope, code])}
      message="Couldn’t check this event code. Check your connection and try again."
    >
      <ResolveJoin code={code} />
    </EventBoundary>
  ) : (
    <EventMessage>
      <ConnectionStatus />
    </EventMessage>
  );
}

function ResolveJoin({ code }: { code: string }) {
  // The app's identity signal (lib/use-app-auth.ts): a session with pending
  // tasks reads as signed out here too, so the join panel offers the
  // sign-in that completes them.
  const { live } = usePlayerConnection();
  const resolution = useJoinCode(code ?? "", useAppAuth());
  return (
    <MountedRead
      value={resolution}
      pending={
        resolution.state === "loading" ||
        (!live && resolution.state === "unverified")
      }
    >
      {(read) => <ResolvedJoin resolution={read} />}
    </MountedRead>
  );
}

function ResolvedJoin({ resolution }: { resolution: JoinCodeResolution }) {
  const { userId } = useAuth();
  const { live } = usePlayerConnection();

  if (resolution.state === "series") {
    return (
      <JoinSeries
        key={`${userId}:${resolution.seriesCode}:${resolution.inviteCode ?? ""}`}
        seriesCode={resolution.seriesCode}
        inviteCode={resolution.inviteCode}
      />
    );
  }
  if (!live && resolution.state !== "resolved")
    return (
      <EventMessage>
        <ConnectionStatus />
      </EventMessage>
    );
  if (resolution.state === "loading") {
    return <Loading />;
  }
  if (resolution.state === "notFound") {
    return <CodeNotFound />;
  }
  // A private event's code resolves only for a verified identity, so with
  // the gate given up the code is not known to be wrong: offer the recovery.
  if (resolution.state === "unverified") {
    return <UnverifiedViewerShell />;
  }
  // Signed out, the same null may be a private event signing in opens.
  if (resolution.state === "signInToView") {
    return <SignInToView />;
  }
  return (
    <JoinByCode
      publicCode={resolution.publicCode}
      inviteCode={resolution.inviteCode}
    />
  );
}

function JoinByCode({
  publicCode,
  inviteCode,
}: {
  publicCode: string;
  inviteCode?: string;
}) {
  const { userId } = useAuth();
  return (
    <EventAccess
      code={publicCode}
      key={`${userId}:${publicCode}:${inviteCode ?? ""}`}
      inviteCode={inviteCode}
    >
      {(access) => (
        <JoinEvent
          publicCode={publicCode}
          inviteCode={inviteCode}
          access={access}
        />
      )}
    </EventAccess>
  );
}

// A series' code opens its list of sessions. Each opens its own event page,
// which registers the player; back from there returns here. An on-demand event's
// code opens its line while that takes players.
function JoinSeries({
  seriesCode,
  inviteCode,
}: {
  seriesCode: string;
  inviteCode?: string;
}) {
  const { live } = usePlayerConnection();
  const router = useRouter();
  const navigation = useNavigation();
  const read = useSeriesPage(seriesCode, inviteCode, useAppAuth());
  const name = read.state === "ready" ? read.page.name : undefined;
  useEffect(() => {
    navigation.setOptions({ title: name ?? "Join event" });
    return () => navigation.setOptions({ title: "Join event" });
  }, [navigation, name]);
  if (!live)
    return (
      <EventMessage>
        <ConnectionStatus />
      </EventMessage>
    );
  switch (read.state) {
    case "loading":
      return <Loading />;
    case "notFound":
      return <CodeNotFound />;
    case "unverified":
      return <UnverifiedViewerShell />;
    case "signInToView":
      return <SignInToView />;
    case "ready":
      // Players join an on-demand event's line, never one of its sessions.
      if (read.page.line)
        return (
          <JoinByCode
            publicCode={read.page.line.publicCode}
            inviteCode={inviteCode}
          />
        );
      return (
        <SeriesView
          page={read.page}
          onOpen={(code) =>
            router.push({
              pathname: "/tournaments/[code]",
              params: { code, ...(inviteCode && { invite: inviteCode }) },
            })
          }
        />
      );
  }
}

function JoinEvent({
  publicCode,
  inviteCode,
  access,
}: {
  publicCode: string;
  inviteCode?: string;
  access: PlayerTournamentAccess;
}) {
  const { live } = usePlayerConnection();
  const router = useRouter();

  // As on the event page: setOptions, never a <Stack.Screen> inside the
  // route (see tournaments/[code].tsx).
  const navigation = useNavigation();
  const eventName =
    !live || access.state === "notFound"
      ? undefined
      : access.event?.tournament.name;
  useEffect(() => {
    navigation.setOptions({ title: eventName ?? "Join event" });
    return () => navigation.setOptions({ title: "Join event" });
  }, [navigation, eventName]);

  // Back from the event page goes home, never to this join screen (it has
  // nothing left to offer) or to the scanner below it, whose camera would
  // turn on again. Arrived from home or a link ([index, join]), replacing
  // this screen does that. From the scanner ([index, scan, join]) a replace
  // would leave the scanner under the event, so dismissTo pops back to
  // home first and the event is pushed onto it; expo-router's routing queue
  // dispatches the two in order against the Home stack.
  const openEvent = () => {
    const event = {
      pathname: "/tournaments/[code]",
      params: { code: publicCode },
    } as const;
    if (navigation.getState()?.routes.some((route) => route.name === "scan")) {
      router.dismissTo("/");
      router.push(event);
    } else {
      router.replace(event);
    }
  };
  const view = (
    signedIn: boolean,
    registration: PlayerRegistration | null | undefined,
  ) =>
    access.state === "notFound" || access.event === null ? null : (
      <JoinEventView
        event={access.event}
        signedIn={signedIn}
        registration={registration}
        inviteCode={inviteCode}
        onOpenEvent={openEvent}
      />
    );

  if (!live && access.state !== "notRegistered" && access.state !== "ready")
    return (
      <EventMessage>
        <ConnectionStatus />
      </EventMessage>
    );
  switch (access.state) {
    case "notFound":
      return <CodeNotFound />;
    case "unverified":
      return <UnverifiedViewerShell />;
    case "loading":
      // Once the event is known, the summary shows while the viewer's
      // registration loads.
      return access.event === null ? <Loading /> : view(true, undefined);
    case "signedOut":
      return view(false, null);
    case "notRegistered":
    case "ready":
      return view(true, access.registration);
    default: {
      // A new ladder state must choose a shell here, never fall through to
      // an empty screen.
      const unhandled: never = access;
      throw new Error(`Unhandled access state: ${JSON.stringify(unhandled)}`);
    }
  }
}

function Loading() {
  return (
    <EventMessage>
      <ActivityIndicator color={palette.mutedForeground} />
      <Text accessibilityLiveRegion="polite" style={ui.muted}>
        Checking event code…
      </Text>
    </EventMessage>
  );
}

function SignInToView() {
  return (
    <EventMessage>
      <Text accessibilityRole="header" style={ui.title}>
        Sign in to view this event
      </Text>
      <Text style={ui.muted}>
        This may be a private event. Sign in to see it, or check the code with
        the organizer.
      </Text>
      <SignInButton />
    </EventMessage>
  );
}

// Unknown, unpublished and revoked codes must give the same answer.
function CodeNotFound() {
  return (
    <EventMessage>
      <Text accessibilityRole="alert" style={ui.title}>
        Code not found
      </Text>
      <Text style={ui.muted}>
        This code doesn’t open an event. Check it with the organizer.
      </Text>
    </EventMessage>
  );
}
