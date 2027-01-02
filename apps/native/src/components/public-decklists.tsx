import { useAuth } from "@clerk/expo";
import {
  usePublicDecklists,
  useOpponentDecklist,
  type OpponentDecklistLink,
  type DecklistReaderProps,
} from "@paper-pairings/core";
import { useRouter } from "expo-router";
import { memo, useCallback, useEffect, useState, type ReactNode } from "react";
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
import { Action, listWindow, RetryBoundary, ui } from "./player/controls";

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
        <DecklistModal title="Decklists" close={close}>
          <Reader {...props} code={code} select={select} />
        </DecklistModal>
      )}
    </>
  );
}

function DecklistModal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  return (
    <Modal visible onRequestClose={close}>
      <SafeAreaView style={[ui.fill, { backgroundColor: palette.background }]}>
        <View style={[ui.content, ui.fill]}>
          <View style={ui.row}>
            <Text accessibilityRole="header" style={[ui.title, ui.fill]}>
              {title}
            </Text>
            <Action label="Close" onPress={close} />
          </View>
          <RetryBoundary>{children}</RetryBoundary>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

export function OpponentDecklist({ link }: { link: OpponentDecklistLink }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Action label="View opponent’s decklist" onPress={() => setOpen(true)} />
      {open && (
        <DecklistModal title="Opponent’s decklist" close={() => setOpen(false)}>
          <OpponentReader link={link} />
        </DecklistModal>
      )}
    </>
  );
}

function OpponentReader({ link }: { link: OpponentDecklistLink }) {
  const { status, boards, settled } = useOpponentDecklist(link);
  useAnnounceStatus(status, settled);
  return (
    <>
      <Text accessibilityLiveRegion="polite" style={ui.title}>
        {status}
      </Text>
      <Boards boards={boards} />
    </>
  );
}

type Player = NonNullable<
  ReturnType<typeof usePublicDecklists>["players"]
>[number];
const playerKey = (player: Player) => player.code;
const PlayerRow = memo(function PlayerRow({
  code,
  name,
  select,
}: Pick<Player, "code" | "name"> & { select: (code: string) => void }) {
  return <Action label={name} onPress={() => select(code)} />;
});

function Reader(
  props: DecklistReaderProps & { select: (code?: string) => void },
) {
  const { code, select } = props;
  const { status, boards, search, setSearch, players, settled } =
    usePublicDecklists(props);
  useAnnounceStatus(status, settled);
  // Typing renders this screen on every key. The rows stay as they are.
  const renderPlayer = useCallback(
    ({ item }: { item: Player }) => (
      <PlayerRow code={item.code} name={item.name} select={select} />
    ),
    [select],
  );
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
        <Boards boards={boards} />
      ) : (
        <FlatList
          data={players ?? []}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={ui.stack}
          keyExtractor={playerKey}
          renderItem={renderPlayer}
          windowSize={listWindow}
        />
      )}
    </>
  );
}

function useAnnounceStatus(status: string, settled: boolean) {
  useEffect(() => {
    if (Platform.OS === "ios" && settled) {
      AccessibilityInfo.announceForAccessibility(status);
    }
  }, [settled, status]);
}

function Boards({
  boards,
}: Pick<ReturnType<typeof usePublicDecklists>, "boards">) {
  return (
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
  );
}
