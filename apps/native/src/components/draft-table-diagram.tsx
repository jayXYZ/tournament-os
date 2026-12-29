import type { DraftTable } from "@paper-pairings/core";
import { tableSeatPositions } from "@paper-pairings/shared/draft";
import { StyleSheet, Text, View } from "react-native";

import { palette } from "@/lib/palette";

// The viewer's draft table from above, turned so their own seat is nearest.
export function DraftTableDiagram({ table }: { table: DraftTable }) {
  const mine = table.seats.findIndex(
    (seat) => seat.seatNumber === table.mySeat,
  );
  const positions = tableSeatPositions(table.seats.length, mine + 1);

  return (
    <View style={styles.square}>
      <View style={styles.table} />
      {table.seats.map((seat, index) => {
        const isMine = index === mine;
        const { x, y } = positions[index];
        const name = isMine ? "You" : seat.left ? "Left the event" : seat.label;
        return (
          <View
            key={seat.seatNumber}
            accessible
            accessibilityLabel={`Seat ${seat.seatNumber}, ${name}`}
            // The ring sits just inside the square, leaving room for names.
            style={[
              styles.seat,
              { left: `${38.5 + x * 38}%`, top: `${39 + y * 39}%` },
            ]}
          >
            <View
              style={[
                styles.marker,
                isMine && styles.myMarker,
                seat.left && styles.leftMarker,
              ]}
            >
              <Text
                maxFontSizeMultiplier={1.2}
                style={[
                  styles.number,
                  isMine && styles.myNumber,
                  seat.left && styles.name,
                ]}
              >
                {seat.seatNumber}
              </Text>
            </View>
            <Text
              numberOfLines={2}
              maxFontSizeMultiplier={1.2}
              style={[styles.name, isMine && styles.myName]}
            >
              {name}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  square: {
    alignSelf: "center",
    width: "100%",
    maxWidth: 440,
    aspectRatio: 1,
  },
  table: {
    position: "absolute",
    top: "29%",
    right: "29%",
    bottom: "29%",
    left: "29%",
    borderRadius: 999,
    borderWidth: 2,
    borderColor: palette.border,
    backgroundColor: palette.inputMuted,
  },
  seat: {
    position: "absolute",
    width: "23%",
    height: "22%",
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
  },
  marker: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: palette.secondary,
    alignItems: "center",
    justifyContent: "center",
  },
  myMarker: {
    backgroundColor: palette.primary,
    borderColor: palette.primary,
  },
  leftMarker: { backgroundColor: palette.card, borderStyle: "dashed" },
  number: {
    color: palette.foreground,
    fontSize: 15,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  myNumber: { color: palette.primaryForeground },
  name: {
    color: palette.mutedForeground,
    fontSize: 12,
    lineHeight: 15,
    textAlign: "center",
  },
  myName: { color: palette.foreground, fontWeight: "700" },
});
