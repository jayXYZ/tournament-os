import { api } from "@paper-pairings/backend/convex/_generated/api";
import type { Id } from "@paper-pairings/backend/convex/_generated/dataModel";
import { useLivePlayerWrite, userErrorMessage } from "@paper-pairings/core";
import { useConvex, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import type { NavigationProp } from "expo-router/react-navigation";
import { useNavigation, useRouter } from "expo-router";
import { SymbolView, type SymbolViewProps } from "expo-symbols";
import { useEffect, useRef, useState } from "react";
import {
  BackHandler,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";

import { RetryBoundary } from "@/components/player/controls";
import { startingLife, type Side } from "@/lib/life-history";
import { playerName, type LifeSource } from "@/lib/life-source";
import { resetLife } from "@/lib/life-totals";
import { palette } from "@/lib/palette";
import { usePlayerConnection } from "@/lib/player-connection";
import { tabClearance } from "@/lib/tab-spacing";
import {
  connectTable,
  disconnectTable,
  finishTableGame,
  flipTable,
  type TableMatch,
} from "@/lib/table-tracker";

type MenuView = "menu" | "reset" | "connect" | "disconnect";
type Tables = FunctionReturnType<typeof api.broadcasts.tracker.tables>;

export function LifeTrackerSettings({
  life,
  side,
  inset,
  onClose,
  onHistory,
}: {
  life: LifeSource;
  side: Side;
  onHistory: () => void;
  inset: number;
  onClose: () => void;
}) {
  const router = useRouter();
  const navigation = useNavigation<NavigationProp<{ "(home)": undefined }>>();
  const { live, subject } = usePlayerConnection();
  const { width } = useWindowDimensions();
  const [view, setView] = useState<MenuView>("menu");
  const { table } = life;
  const match = table?.match;
  const back = () => setView("menu");

  const titles: Record<MenuView, string> = {
    menu: match
      ? playerName(match[side], side)
      : side === "top"
        ? "Player 2"
        : "Player 1",
    reset: match ? `Who won game ${match.gameNumber}?` : "Reset life totals?",
    connect: "Connect to broadcast",
    disconnect: "Disconnect?",
  };

  useEffect(() => {
    if (Platform.OS !== "android") return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      onClose();
      return true;
    });
    return () => back.remove();
  }, [onClose]);

  function confirmReset() {
    resetLife();
    onClose();
  }

  function returnToApp() {
    onClose();
    if (router.canGoBack()) router.back();
    else navigation.reset({ index: 0, routes: [{ name: "(home)" }] });
  }

  // Stay inside the tab screen so the platform bar remains interactive.
  // Only Player 1 shares an edge with the bar. Player 2 faces the other end.
  // A tablet has room for the menu beside the bar.
  const aboveBar = side === "bottom" && width < 760;
  const menuInset = aboveBar ? inset + tabClearance : inset;
  return (
    <View
      style={[styles.overlay, side === "top" && styles.rotated]}
      onAccessibilityEscape={onClose}
    >
      <Pressable
        testID="tracker-menu-backdrop"
        accessible={false}
        style={StyleSheet.absoluteFill}
        onPress={onClose}
      />
      <View style={[styles.anchor, { bottom: menuInset + 12 }]}>
        <View style={styles.menu}>
          <ScrollView bounces={false}>
            <View style={styles.header}>
              <Text accessibilityRole="header" style={styles.title}>
                {titles[view]}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close settings"
                style={({ pressed }) => [
                  styles.close,
                  pressed && styles.pressed,
                ]}
                onPress={onClose}
              >
                <SymbolView
                  name={{ ios: "xmark", android: "close" }}
                  size={17}
                  tintColor={palette.mutedForeground}
                  fallback={<Text style={styles.label}>×</Text>}
                />
              </Pressable>
            </View>
            {view === "menu" && (
              <>
                <MenuAction
                  label="Return to app"
                  icon={{
                    ios: "arrow.uturn.backward",
                    android: "arrow_back",
                  }}
                  onPress={returnToApp}
                />
                <MenuAction
                  label="Life history"
                  icon={{ ios: "clock.arrow.circlepath", android: "history" }}
                  onPress={onHistory}
                />
                {!table && live && subject && (
                  <RetryBoundary hideFallback>
                    <ConnectItem onPress={() => setView("connect")} />
                  </RetryBoundary>
                )}
                {match && (
                  <MenuAction
                    label="Switch ends"
                    icon={{ ios: "arrow.up.arrow.down", android: "swap_vert" }}
                    onPress={() => {
                      flipTable();
                      onClose();
                    }}
                  />
                )}
                {(!table || match) && (
                  <MenuAction
                    label="Reset"
                    icon={{
                      ios: "arrow.counterclockwise",
                      android: "restart_alt",
                    }}
                    danger
                    onPress={() => setView("reset")}
                  />
                )}
                {table && (
                  <MenuAction
                    label="Disconnect"
                    icon={{ ios: "xmark.circle", android: "cancel" }}
                    danger
                    onPress={() => setView("disconnect")}
                  />
                )}
              </>
            )}
            {view === "reset" && !table && (
              <>
                <Text style={styles.description}>
                  Both players will start at {startingLife} life. Games with
                  life changes are saved in life history.
                </Text>
                <MenuAction label="Cancel" onPress={back} />
                <MenuAction
                  label="Reset both players"
                  danger
                  onPress={confirmReset}
                />
              </>
            )}
            {view === "reset" && match && (
              <FinishGame match={match} onBack={back} onClose={onClose} />
            )}
            {view === "connect" && (
              <RetryBoundary
                fallback={() => (
                  <Text accessibilityRole="alert" style={styles.description}>
                    Could not load the broadcasts. Close this menu and try
                    again.
                  </Text>
                )}
              >
                <ConnectTable
                  live={live}
                  subject={subject}
                  onBack={back}
                  onClose={onClose}
                />
              </RetryBoundary>
            )}
            {view === "disconnect" && table && (
              <Disconnect table={table} onBack={back} onClose={onClose} />
            )}
          </ScrollView>
        </View>
      </View>
    </View>
  );
}

const useTables = () => useQuery(api.broadcasts.tracker.tables, {});

// Players never see this. The server lists only broadcasts the account can run.
function ConnectItem({ onPress }: { onPress: () => void }) {
  return useTables()?.length ? (
    <MenuAction
      label="Connect to broadcast"
      icon={{ ios: "video", android: "videocam" }}
      onPress={onPress}
    />
  ) : null;
}

function ConnectTable({
  live,
  subject,
  onBack,
  onClose,
}: {
  live: boolean;
  subject: string | null;
  onBack: () => void;
  onClose: () => void;
}) {
  const broadcasts = useTables();
  const write = useLivePlayerWrite(subject);
  const [taken, setTaken] = useState<Choice>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const convex = useConvex();
  const closed = useRef(false);
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
    };
  }, []);

  async function connect({ broadcast, table }: Choice) {
    setBusy(true);
    setError(undefined);
    try {
      const trackerId: Id<"tableTrackers"> = await write(
        api.broadcasts.tracker.connect,
        { featureTableId: table.featureTableId, replacing: table.trackerId },
      );
      // The menu was closed meanwhile, perhaps to choose another table.
      if (closed.current) {
        await convex.mutation(api.broadcasts.tracker.disconnect, { trackerId });
        return;
      }
      connectTable(trackerId, `${broadcast.name} · ${table.label}`);
      onClose();
    } catch (cause) {
      setTaken(undefined);
      setBusy(false);
      setError(userErrorMessage(cause) ?? "Could not connect. Try again.");
    }
  }

  if (taken)
    return (
      <>
        <Text style={styles.description}>
          Another device is counting life at {taken.table.label}. If you take
          over, it stops updating the broadcast.
        </Text>
        <MenuAction
          label="Cancel"
          disabled={busy}
          onPress={() => setTaken(undefined)}
        />
        <MenuAction
          label="Take over"
          danger
          disabled={busy || !live}
          onPress={() => void connect(taken)}
        />
      </>
    );
  return (
    <>
      <Text style={styles.description}>
        Life totals here will show on the overlay. Your own game is saved and
        comes back when you disconnect.
      </Text>
      {error && (
        <Text
          accessibilityRole="alert"
          style={[styles.description, { color: palette.destructive }]}
        >
          {error}
        </Text>
      )}
      {broadcasts?.map((broadcast) => (
        <View key={broadcast.broadcastId}>
          <Text style={styles.group}>
            {[broadcast.name, broadcast.event ?? broadcast.organization].join(
              " · ",
            )}
          </Text>
          {broadcast.tables.map((table) => (
            <MenuAction
              key={table.featureTableId}
              label={table.trackerId ? `${table.label} (in use)` : table.label}
              accessibilityLabel={`${broadcast.name}, ${table.label}${
                table.trackerId ? ", in use" : ""
              }`}
              disabled={busy || !live}
              onPress={() => {
                const choice = { broadcast, table };
                if (table.trackerId) setTaken(choice);
                else void connect(choice);
              }}
            />
          ))}
        </View>
      ))}
      <MenuAction label="Cancel" disabled={busy} onPress={onBack} />
    </>
  );
}

type Choice = {
  broadcast: Tables[number];
  table: Tables[number]["tables"][number];
};

function FinishGame({
  match,
  onBack,
  onClose,
}: {
  match: TableMatch;
  onBack: () => void;
  onClose: () => void;
}) {
  const finish = (winner: TableMatch[Side]["registrationId"] | null) => {
    finishTableGame(match, winner);
    onClose();
  };
  if (match.decided)
    return (
      <>
        <Text style={styles.description}>
          This match already has a winner. The next match appears here when the
          producer chooses it.
        </Text>
        <MenuAction label="Back" onPress={onBack} />
      </>
    );
  return (
    <>
      <Text style={styles.description}>
        The next game starts at {startingLife} life.
      </Text>
      {(["bottom", "top"] as const).map((side) => (
        <MenuAction
          // Follows the player if the desk swaps sides during a press, and
          // drops the press if it changes the match.
          key={`${match.assignmentRevision}-${match[side].registrationId}`}
          label={playerName(match[side], side)}
          accessibilityLabel={`${playerName(match[side], side)} won`}
          onPress={() => finish(match[side].registrationId)}
        />
      ))}
      <MenuAction label="Drawn game" onPress={() => finish(null)} />
      <MenuAction label="Cancel" onPress={onBack} />
    </>
  );
}

function Disconnect({
  table,
  onBack,
  onClose,
}: {
  table: NonNullable<LifeSource["table"]>;
  onBack: () => void;
  onClose: () => void;
}) {
  const convex = useConvex();
  return (
    <>
      <Text style={styles.description}>
        {table.unsent && table.status !== "lost"
          ? "Some life changes have not been sent yet and will be lost. "
          : ""}
        This device goes back to your own game.
      </Text>
      <MenuAction label="Cancel" onPress={onBack} />
      <MenuAction
        label="Disconnect"
        danger
        onPress={() => {
          const trackerId = disconnectTable();
          // Offline, the desk shows the table as silent and another device can
          // still take it over.
          if (trackerId)
            void convex
              .mutation(api.broadcasts.tracker.disconnect, { trackerId })
              .catch(() => {});
          onClose();
        }}
      />
    </>
  );
}

function MenuAction({
  label,
  accessibilityLabel = label,
  disabled = false,
  icon,
  danger,
  onPress,
}: {
  label: string;
  accessibilityLabel?: string;
  disabled?: boolean;
  icon?: SymbolViewProps["name"];
  danger?: boolean;
  onPress: () => void;
}) {
  const color = danger ? palette.destructive : palette.foreground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      disabled={disabled}
      style={({ pressed }) => [
        styles.row,
        pressed && styles.pressed,
        disabled && styles.disabled,
      ]}
      onPress={onPress}
    >
      {icon && <SymbolView name={icon} tintColor={color} size={19} />}
      <Text style={[styles.label, { color }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(0,0,0,0.35)" },
  rotated: { transform: [{ rotate: "180deg" }] },
  anchor: {
    pointerEvents: "box-none",
    position: "absolute",
    top: "50%",
    left: 12,
    right: 12,
    paddingTop: 12,
    alignItems: "flex-end",
  },
  menu: {
    width: 240,
    maxWidth: "100%",
    flexShrink: 1,
    borderRadius: 20,
    overflow: "hidden",
    backgroundColor: palette.card,
    borderColor: palette.border,
    borderWidth: StyleSheet.hairlineWidth,
  },
  header: { flexDirection: "row", alignItems: "center", paddingLeft: 18 },
  title: {
    flex: 1,
    color: palette.foreground,
    fontSize: 17,
    fontWeight: "700",
    paddingVertical: 12,
  },
  close: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: "center",
    justifyContent: "center",
  },
  description: {
    color: palette.mutedForeground,
    fontSize: 15,
    paddingHorizontal: 18,
    paddingBottom: 14,
  },
  row: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 18,
    paddingVertical: 12,
    gap: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: palette.border,
  },
  pressed: { backgroundColor: palette.secondary },
  disabled: { opacity: 0.55 },
  group: {
    color: palette.mutedForeground,
    fontSize: 14,
    paddingHorizontal: 18,
    paddingVertical: 8,
  },
  label: {
    flexShrink: 1,
    fontSize: 16,
    fontWeight: "500",
    color: palette.foreground,
  },
});
