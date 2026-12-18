import { usePlayerConnection } from "@/lib/player-connection";
import { ConnectionStatus } from "@/components/connection-status";
import { useAuth } from "@clerk/expo";
import { useEffect, useState } from "react";
import { useQuery } from "convex/react";
import {
  AppState,
  Linking,
  ScrollView,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { api } from "@paper-pairings/backend/convex/_generated/api";
import {
  useNotificationSettings,
  useLivePlayerWrite,
  usePlayerTournamentAccess,
  useViewerAuthGate,
  type NotificationOwner,
} from "@paper-pairings/core";
import { useTabScrollInset } from "@/lib/tab-spacing";
import { useAppAuth } from "@/lib/use-app-auth";
import { useNotificationTournament } from "@/lib/tab-tournament";
import { binding, permission, syncDevice } from "@/lib/notification-device";
import { Action, RetryBoundary, ui } from "@/components/player/controls";
import { SignInButton } from "@/components/sign-in-button";
import { UnverifiedViewerActions } from "@/components/unverified-viewer-actions";

export default function NotificationsScreen() {
  const tabInset = useTabScrollInset();
  const code = useNotificationTournament();
  const { live, scope } = usePlayerConnection();
  const { userId } = useAuth();
  const gate = useViewerAuthGate(useAppAuth());
  return (
    <SafeAreaView style={ui.fill} edges={["left", "right"]}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[ui.content, { paddingBottom: 16 + tabInset }]}
        keyboardShouldPersistTaps="handled"
      >
        {!live && <ConnectionStatus />}
        {scope && (
          <RetryBoundary
            message="Couldn’t load notification preferences."
            key={`${scope}:${userId}:${code ?? "account"}`}
          >
            {gate === "signedOut" ? (
              <>
                <Text style={ui.text}>Sign in to manage notifications.</Text>
                <SignInButton />
              </>
            ) : gate === "unverified" ? (
              <>
                <Text style={ui.text}>We couldn’t verify your account.</Text>
                <UnverifiedViewerActions />
              </>
            ) : gate === "pending" || !userId ? (
              <Text style={ui.text}>Loading…</Text>
            ) : code ? (
              <EventSettings code={code} />
            ) : (
              <>
                {live && (
                  <RetryBoundary message="Couldn’t load your devices.">
                    <Devices subject={userId} />
                  </RetryBoundary>
                )}
                <Editor />
              </>
            )}
          </RetryBoundary>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
function EventSettings({ code }: { code: string }) {
  const { live } = usePlayerConnection();
  const access = usePlayerTournamentAccess(code, useAppAuth());
  if (!live && access.state !== "ready") return null;
  if (access.state !== "ready")
    return (
      <Text style={ui.text}>
        {access.state === "loading" ? "Loading…" : "Registration unavailable."}
      </Text>
    );
  return (
    <>
      {live && <Text style={ui.title}>{access.event.tournament.name}</Text>}
      <Editor
        key={access.registration._id}
        ownerId={access.event.tournament._id}
      />
    </>
  );
}

function Devices({ subject }: { subject: string }) {
  const [installation, setInstallation] = useState<string>();
  const [status, setStatus] = useState<string>("Checking…");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const devices = useQuery(api.push.devices, { installation });
  const write = useLivePlayerWrite(subject);
  async function refresh() {
    setStatus(await permission());
    setInstallation((await binding())?.installation);
  }
  useEffect(() => {
    const update = () => void refresh().catch(() => setStatus("unavailable"));
    update();
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") update();
    });
    return () => sub.remove();
  }, []);
  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await fn();
      await refresh();
    } catch {
      setError(
        "Could not update this device. Check your connection and push configuration, then try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={ui.card}>
      <Text style={ui.title} accessibilityRole="header">
        This phone
      </Text>
      <Text style={ui.muted}>
        Get your pairing when you put your phone away. Allow push in account
        defaults below and enable a device. Only one phone receives each alert.
      </Text>
      <Text style={ui.text}>System permission · {status}</Text>
      <Action
        disabled={busy}
        label="Enable on this phone"
        onPress={() => void run(() => syncDevice(subject, "enable"))}
      />
      {status === "denied" && (
        <Action
          label="Open system settings"
          onPress={() =>
            void Linking.openSettings().catch(() =>
              setError(
                "Open Paper Pairings in your phone’s settings to manage notifications.",
              ),
            )
          }
        />
      )}
      {installation && (
        <Action
          disabled={busy}
          label="Disconnect this phone"
          onPress={() => void run(() => syncDevice(subject, "detach"))}
        />
      )}
      {!devices?.length && (
        <Text accessibilityLiveRegion="polite" style={ui.muted}>
          {devices === undefined
            ? "Loading devices…"
            : "No devices connected to this account."}
        </Text>
      )}
      {devices?.map((device, i) => {
        const name = device.current
          ? "This phone"
          : `${device.platform === "ios" ? "iOS" : "Android"} · Device ${i + 1}`;
        return (
          <View key={device.id} style={ui.stack}>
            <Text style={ui.text}>
              {name} · {device.environment} ·{" "}
              {device.preferred
                ? "Preferred"
                : device.available
                  ? "Enabled"
                  : device.permission === "allowed"
                    ? "Reconnect required"
                    : device.permission}
            </Text>
            {device.available && !device.preferred && (
              <Action
                disabled={busy}
                label={`Use ${name}`}
                onPress={() =>
                  void run(() => write(api.push.prefer, { id: device.id }))
                }
              />
            )}
          </View>
        );
      })}
      {!!error && (
        <Text accessibilityRole="alert" style={ui.error}>
          {error}
        </Text>
      )}
    </View>
  );
}
function Toggle({
  label,
  on,
  change,
  disabled,
  source,
}: {
  label: string;
  on: boolean;
  change: (value: boolean) => void;
  disabled?: boolean;
  source?: string;
}) {
  return (
    <View style={ui.row}>
      <View style={ui.fill}>
        <Text style={ui.text}>{label}</Text>
        {source && <Text style={ui.muted}>{source}</Text>}
      </View>
      <Switch
        accessibilityLabel={[label, source].filter(Boolean).join(", ")}
        value={on}
        disabled={disabled}
        onValueChange={change}
      />
    </View>
  );
}
function Editor({ ownerId }: { ownerId?: NotificationOwner }) {
  const { live, subject } = usePlayerConnection();
  const form = useNotificationSettings(ownerId, useLivePlayerWrite(subject));
  if (!live) return null;
  if (!form)
    return (
      <Text style={ui.text}>
        {form === null
          ? "Notification preferences unavailable for this account."
          : "Loading notification preferences…"}
      </Text>
    );
  const { groups, settings, change, busy, dirty, overridden, message, submit } =
    form;
  const { quiet } = settings;
  return (
    <>
      <Text accessibilityRole="header" style={ui.title}>
        {ownerId ? "This event" : "Account defaults"}
      </Text>
      {ownerId ? (
        <Text style={ui.muted}>
          Turn off account alerts just for this event. {settings.zone}
          {quiet && ` · Quiet from ${quiet.from} to ${quiet.to}`}
        </Text>
      ) : (
        <View style={ui.card}>
          <Toggle
            label="Allow push notifications"
            on={settings.enabled}
            change={(enabled) => change({ enabled })}
            disabled={busy}
          />
          <Toggle
            label="Show table and opponent’s first name on the lock screen"
            on={settings.detailed}
            change={(detailed) => change({ detailed })}
            disabled={busy}
          />
          <Text style={ui.text}>Time zone (IANA)</Text>
          <TextInput
            style={ui.input}
            accessibilityLabel="Time zone"
            value={settings.zone}
            editable={!busy}
            onChangeText={(zone) => change({ zone })}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Toggle
            label="Quiet hours"
            on={!!quiet}
            change={(on) =>
              change({ quiet: on ? { from: "22:00", to: "08:00" } : null })
            }
            disabled={busy}
          />
          {quiet &&
            (["from", "to"] as const).map((key) => (
              <View key={key}>
                <Text style={ui.text}>
                  {key === "from" ? "From" : "Until"} (24-hour HH:mm)
                </Text>
                <TextInput
                  style={ui.input}
                  editable={!busy}
                  accessibilityLabel={key}
                  value={quiet[key]}
                  onChangeText={(value) =>
                    change({ quiet: { ...quiet, [key]: value } })
                  }
                />
              </View>
            ))}
        </View>
      )}
      {groups.map((group) => (
        <View key={group.label} style={ui.card}>
          <Text style={ui.title} accessibilityRole="header">
            {group.label}
          </Text>
          {group.rows.map((row) => (
            <Toggle key={row.label} {...row} disabled={busy || row.blocked} />
          ))}
        </View>
      ))}
      <Text style={ui.muted}>
        Result reminders also need an organizer schedule. Match reporting,
        admission, payments and email stay available.
      </Text>
      <Action
        primary
        label="Save notifications"
        disabled={busy || !dirty}
        onPress={() => void submit()}
      />
      {!!ownerId && (
        <Action
          label="Use account defaults"
          disabled={busy || (!dirty && !overridden)}
          onPress={() => void submit(true)}
        />
      )}
      <Text accessibilityLiveRegion="polite" style={ui.text}>
        {message}
      </Text>
    </>
  );
}
