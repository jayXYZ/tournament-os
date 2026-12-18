import { useAuth } from "@clerk/expo";
import {
  usePublicDecklists,
  type DecklistReaderProps,
} from "@paper-pairings/core";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import {
  AccessibilityInfo,
  FlatList,
  Modal,
  Platform,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { palette } from "@/lib/palette";
import { Action, RetryBoundary, ui } from "./player/controls";

export function PublicDecklists({
  canView,
  ...props
}: DecklistReaderProps & { canView: boolean }) {
  const { userId } = useAuth();
  if (!canView) {
    return props.code ? (
      <Text accessibilityRole="alert" style={ui.muted}>
        This decklist is unavailable to you.
      </Text>
    ) : null;
  }
  return (
    <Launcher
      key={JSON.stringify([
        userId,
        props.publicCode,
        props.inviteCode,
        props.code,
      ])}
      {...props}
    />
  );
}

function Launcher(props: DecklistReaderProps) {
  const router = useRouter();
  const [open, setOpen] = useState(!!props.code);
  const [code, select] = useState(props.code);
  function close() {
    setOpen(false);
    select(undefined);
    // A rewind removes the launcher. Don't reopen a dismissed link when
    // play restarts, and leave any private invite in place.
    if (props.code) router.setParams({ decklist: undefined });
  }
  return (
    <>
      <Action label="Decklists" onPress={() => setOpen(true)} />
      {open && (
        <Modal visible onRequestClose={close}>
          <SafeAreaView
            style={[ui.fill, { backgroundColor: palette.background }]}
          >
            <View style={[ui.content, ui.fill]}>
              <View style={ui.row}>
                <Text accessibilityRole="header" style={[ui.title, ui.fill]}>
                  Decklists
                </Text>
                <Action label="Close" onPress={close} />
              </View>
              <RetryBoundary>
                <Reader {...props} code={code} select={select} />
              </RetryBoundary>
            </View>
          </SafeAreaView>
        </Modal>
      )}
    </>
  );
}

function Reader(
  props: DecklistReaderProps & { select: (code?: string) => void },
) {
  const { code, select } = props;
  const { status, boards, search, setSearch, players, settled } =
    usePublicDecklists(props);
  useEffect(() => {
    if (Platform.OS === "ios" && settled) {
      AccessibilityInfo.announceForAccessibility(status);
    }
  }, [settled, status]);
  return (
    <>
      {code ? (
        <Action label="All players" onPress={() => select(undefined)} />
      ) : (
        <TextInput
          accessibilityLabel="Search players"
          placeholder="Search players"
          maxLength={200}
          placeholderTextColor={palette.mutedForeground}
          style={ui.input}
          value={search}
          onChangeText={setSearch}
          autoCorrect={false}
        />
      )}
      <Text accessibilityLiveRegion="polite" style={code ? ui.title : ui.muted}>
        {status}
      </Text>
      {code ? (
        <ScrollView contentContainerStyle={ui.stack}>
          {boards.map(({ title, cards, total, companion }) => (
            <View key={title} style={ui.card}>
              <Text accessibilityRole="header" style={ui.title}>
                {title} · {total}
              </Text>
              {cards.map(({ name, quantity }) => (
                <Text key={name} style={ui.text}>
                  {quantity} × {name}
                  {companion === name ? " · 1 declared Companion" : null}
                </Text>
              ))}
            </View>
          ))}
        </ScrollView>
      ) : (
        <FlatList
          data={players ?? []}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={ui.stack}
          keyExtractor={(player) => player.code}
          renderItem={({ item }) => (
            <Action label={item.name} onPress={() => select(item.code)} />
          )}
        />
      )}
    </>
  );
}
