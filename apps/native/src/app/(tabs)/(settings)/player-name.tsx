import { api } from "@paper-pairings/backend/convex/_generated/api";
import { useAuthedQueryArgs, usePlayerNamesForm } from "@paper-pairings/core";
import { useLivePlayerWrite } from "@paper-pairings/core/player-writes";
import type { PlayerNames } from "@paper-pairings/shared/player-name";
import { useQuery } from "convex/react";
import { useState } from "react";
import { ScrollView, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ConnectionStatus } from "@/components/connection-status";
import { RetryBoundary, ui } from "@/components/player/controls";
import { PlayerNamesFields } from "@/components/player-names-form";
import { SignInButton } from "@/components/sign-in-button";
import { usePlayerConnection } from "@/lib/player-connection";
import { useTabScrollInset } from "@/lib/tab-spacing";

export default function PlayerNameScreen() {
  const tabInset = useTabScrollInset();
  const { live, scope, subject } = usePlayerConnection();
  return (
    <SafeAreaView style={ui.fill} edges={["left", "right"]}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[ui.content, { paddingBottom: 16 + tabInset }]}
      >
        {!live && <ConnectionStatus />}
        {live && !subject && (
          <>
            <Text style={ui.text}>Sign in to manage your player name.</Text>
            <SignInButton />
          </>
        )}
        {scope && subject && (
          <RetryBoundary key={scope} message="Couldn’t load your player name.">
            <SavedNames subject={subject} />
          </RetryBoundary>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function SavedNames({ subject }: { subject: string }) {
  const me = useQuery(api.users.me, useAuthedQueryArgs({}));
  // Keep the editor mounted through a connection gap.
  const [names, setNames] = useState<PlayerNames>();
  if (me?.playerNames && !names) setNames(me.playerNames);
  return names ? (
    <Editor subject={subject} names={names} />
  ) : (
    <Text style={ui.muted}>Loading…</Text>
  );
}

function Editor({ subject, names }: { subject: string; names: PlayerNames }) {
  const [saved, setSaved] = useState(false);
  const form = usePlayerNamesForm({
    initial: names,
    write: useLivePlayerWrite(subject),
    onSaved: () => setSaved(true),
  });
  return (
    <>
      <Text style={ui.muted}>
        Changes reach your entries and current standings right away. Pairings
        already made keep your previous name.
      </Text>
      <PlayerNamesFields
        form={{
          ...form,
          change: (values) => {
            setSaved(false);
            form.change(values);
          },
        }}
        submitLabel="Save"
      />
      {saved && (
        <Text accessibilityLiveRegion="polite" style={ui.text}>
          Your player name is saved.
        </Text>
      )}
    </>
  );
}
