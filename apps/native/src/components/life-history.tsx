import { ControlSymbol, type SymbolName } from "@/components/control-symbol";
import { memo, useMemo, useRef, useState } from "react";
import {
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { Action } from "@/components/player/controls";
import { ledger, type LifeRow, type Side } from "@/lib/life-history";
import { readArchive, useLifeTotals } from "@/lib/life-totals";
import { palette } from "@/lib/palette";

const players = { bottom: "Player 1", top: "Player 2" };
// Each ledger lists its own player first.
const columnsFor: Record<Side, Side[]> = {
  bottom: ["bottom", "top"],
  top: ["top", "bottom"],
};

function signed(value: number) {
  return value > 0 ? `+${value}` : String(value);
}

function elapsed(start: number, time: number) {
  const seconds = Math.max(0, Math.floor((time - start) / 1000));
  return [Math.floor(seconds / 60), seconds % 60]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
}

function IconButton({
  label,
  icon,
  onPress,
  disabled = false,
}: {
  label: string;
  icon: SymbolName;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.icon,
        disabled && styles.disabled,
        pressed && styles.pressed,
      ]}
    >
      <ControlSymbol name={icon} size={20} tintColor={palette.foreground} />
    </Pressable>
  );
}

export function LifeHistory({
  side,
  inset,
  onClose,
}: {
  side: Side;
  inset: number;
  onClose: () => void;
}) {
  const { current, archives } = useLifeTotals();
  const [index, setIndex] = useState(archives.length);
  const id = archives[index];
  const live = id === undefined;
  const archived = useMemo(
    () => (id === undefined ? null : readArchive(id)),
    [id],
  );
  const game = live ? current : archived;
  const rows = useMemo(() => (game ? ledger(game) : []), [game]);
  const list = useRef<FlatList<LifeRow>>(null);
  const follow = useRef(true);
  function showGame(next: number) {
    follow.current = true;
    setIndex(next);
  }
  function updateFollow({
    nativeEvent,
  }: NativeSyntheticEvent<NativeScrollEvent>) {
    const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
    follow.current =
      contentSize.height - contentOffset.y - layoutMeasurement.height <= 32;
  }

  return (
    <View
      onAccessibilityEscape={onClose}
      style={[styles.screen, { paddingBottom: inset + 8 }]}
    >
      <View style={styles.header}>
        <View style={styles.caption}>
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={1.3}
            style={styles.title}
            accessibilityRole="header"
          >
            Life history
          </Text>
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={1.3}
            style={styles.muted}
          >
            Game {index + 1} · {live ? "Current" : "Archived"}
          </Text>
        </View>
        {archives.length > 0 && (
          <>
            <IconButton
              label="Previous game"
              disabled={index === 0}
              icon={{ ios: "chevron.left", android: "chevron_left" }}
              onPress={() => showGame(index - 1)}
            />
            <IconButton
              label="Next game"
              disabled={live}
              icon={{ ios: "chevron.right", android: "chevron_right" }}
              onPress={() => showGame(index + 1)}
            />
          </>
        )}
        <IconButton
          label="Close life history"
          icon={{ ios: "xmark", android: "close" }}
          onPress={onClose}
        />
      </View>
      <View style={styles.table}>
        <View style={[styles.row, styles.head]}>
          <Text
            maxFontSizeMultiplier={1.3}
            style={[styles.column, styles.time]}
          >
            Elapsed
          </Text>
          {columnsFor[side].map((player) => (
            <View key={player} style={styles.cell}>
              <View
                style={[
                  styles.dot,
                  player === "bottom" ? styles.coral : styles.blue,
                ]}
              />
              <Text maxFontSizeMultiplier={1.3} style={styles.column}>
                {players[player]}
              </Text>
            </View>
          ))}
        </View>
        <FlatList
          key={index}
          ref={list}
          data={rows}
          keyExtractor={(_, i) => String(i)}
          onScrollBeginDrag={() => {
            follow.current = false;
          }}
          onMomentumScrollBegin={() => {
            follow.current = false;
          }}
          onScrollEndDrag={updateFollow}
          onMomentumScrollEnd={updateFollow}
          onContentSizeChange={() => {
            if (live && follow.current)
              list.current?.scrollToEnd({ animated: false });
          }}
          ListHeaderComponent={
            game && !live ? (
              <Text style={[styles.muted, styles.date]}>
                {new Date(game.startedAt).toLocaleString(undefined, {
                  month: "short",
                  day: "numeric",
                  hour: "numeric",
                  minute: "2-digit",
                })}
              </Text>
            ) : undefined
          }
          renderItem={({ item, index: rowIndex }) =>
            game && (
              <Entry
                side={side}
                change={item.change}
                top={item.totals.top}
                bottom={item.totals.bottom}
                startedAt={game.startedAt}
                latest={rowIndex === rows.length - 1}
              />
            )
          }
          ListFooterComponent={
            <>
              {!game ? (
                <Text style={styles.hint}>
                  Couldn’t read this game on this device.
                </Text>
              ) : rows.length === 1 ? (
                <Text style={styles.hint}>
                  {live
                    ? "Life changes will appear here as you play."
                    : "No life changes were recorded."}
                </Text>
              ) : null}
              {!live && (
                <Action
                  label="Back to current game"
                  onPress={() => showGame(archives.length)}
                />
              )}
            </>
          }
        />
      </View>
    </View>
  );
}

// A tap rebuilds the whole ledger. Take a row's parts rather than the row, so
// that only the rows it changed render again.
const Entry = memo(function Entry({
  side: owner,
  change,
  top,
  bottom,
  startedAt,
  latest,
}: {
  side: Side;
  change: LifeRow["change"];
  top: number;
  bottom: number;
  startedAt: number;
  latest: boolean;
}) {
  const columns = columnsFor[owner];
  const totals = { top, bottom };
  const when = change ? elapsed(startedAt, change.taps[0]) : "Start";
  return (
    <View
      accessible
      accessibilityLabel={[
        when,
        change?.undo && "Undo",
        change && `${players[change.side]} ${signed(change.delta)}`,
        ...columns.map((side) => `${players[side]} at ${totals[side]}`),
      ]
        .filter(Boolean)
        .join(", ")}
      style={[styles.row, latest && styles.latest]}
    >
      <View style={styles.time}>
        <Text style={styles.muted}>{when}</Text>
        {change?.undo && <Text style={styles.correction}>Undo</Text>}
      </View>
      {columns.map((side) => {
        const delta = change?.side === side ? change.delta : 0;
        return (
          <View key={side} style={styles.cell}>
            <Text
              style={[styles.value, (delta !== 0 || !change) && styles.current]}
            >
              {totals[side]}
            </Text>
            {delta !== 0 && (
              <Text
                style={[styles.badge, delta > 0 ? styles.gain : styles.loss]}
              >
                {signed(delta)}
              </Text>
            )}
          </View>
        );
      })}
    </View>
  );
});

const styles = StyleSheet.create({
  current: { color: palette.foreground, fontWeight: "700" },
  screen: {
    flex: 1,
    backgroundColor: palette.background,
    paddingHorizontal: 12,
    paddingTop: 20,
    gap: 8,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  title: { fontSize: 20, fontWeight: "700", color: palette.foreground },
  icon: {
    height: 44,
    width: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: palette.secondary,
  },
  pressed: { opacity: 0.67 },
  disabled: { opacity: 0.3 },
  caption: { flex: 1, gap: 1 },
  muted: {
    fontSize: 14,
    color: palette.mutedForeground,
    fontVariant: ["tabular-nums"],
  },
  table: {
    flex: 1,
    borderRadius: 18,
    overflow: "hidden",
    backgroundColor: palette.card,
  },
  row: {
    minHeight: 38,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: palette.border,
  },
  head: { minHeight: 34 },
  date: { textAlign: "center", padding: 8 },
  column: { fontSize: 14, color: palette.foreground, fontWeight: "600" },
  dot: { width: 10, height: 10, borderRadius: 5 },
  coral: { backgroundColor: "#E8898F" },
  blue: { backgroundColor: "#86BFE5" },
  time: { width: "24%" },
  cell: {
    flex: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  latest: { backgroundColor: palette.secondary },
  value: {
    fontSize: 18,
    color: palette.mutedForeground,
    fontVariant: ["tabular-nums"],
  },
  badge: {
    fontSize: 14,
    fontWeight: "700",
    borderRadius: 7,
    overflow: "hidden",
    paddingVertical: 3,
    paddingHorizontal: 7,
  },
  gain: { backgroundColor: "rgba(84,206,142,0.16)", color: "#88E9B2" },
  loss: { backgroundColor: palette.destructiveMuted, color: "#FF9EA1" },
  correction: { fontSize: 12, color: palette.foreground },
  hint: {
    padding: 22,
    color: palette.mutedForeground,
    textAlign: "center",
    fontSize: 15,
  },
});
