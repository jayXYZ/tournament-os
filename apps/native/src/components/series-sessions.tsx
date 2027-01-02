import type { describeSession, SeriesSession } from "@paper-pairings/core";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { ui } from "@/components/player/controls";
import { formatCents, formatEventStart } from "@/lib/format";
import { palette } from "@/lib/palette";

const lifecycles = {
  setup: "Setup",
  upcoming: "Upcoming",
  in_progress: "In progress",
  completed: "Completed",
  cancelled: "Cancelled",
} as const;

// One group of a series’ sessions, as describeSession sorts them.
export function Sessions({
  title,
  rows,
  onOpen,
}: {
  title: string;
  rows: ({ session: SeriesSession } & ReturnType<typeof describeSession>)[];
  onOpen: (publicCode: string) => void;
}) {
  if (rows.length === 0) return null;
  return (
    <View style={styles.group}>
      <Text accessibilityRole="header" style={styles.heading}>
        {title}
      </Text>
      {rows.map(({ session, group, note }) => (
        <Pressable
          key={session._id}
          accessibilityRole="button"
          onPress={() => onOpen(session.publicCode)}
          style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        >
          <Text style={styles.name}>{session.name}</Text>
          <Text style={ui.muted}>{formatEventStart(session)}</Text>
          <Text style={ui.muted}>
            {session.registeredCount} of {session.playerCapacity} players
            {session.entryFeeCents
              ? ` · ${formatCents(session.entryFeeCents)} entry`
              : ""}
          </Text>
          {/* "Open now" says it all for a session with room. */}
          {note === null && group === "open" ? null : (
            <Text style={styles.status}>
              {note ?? lifecycles[session.lifecycle]}
            </Text>
          )}
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: 8 },
  heading: { color: palette.foreground, fontSize: 15, fontWeight: "600" },
  row: {
    padding: 14,
    gap: 4,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: palette.border,
    backgroundColor: palette.card,
  },
  pressed: { opacity: 0.7 },
  name: { color: palette.foreground, fontSize: 17, fontWeight: "600" },
  status: { color: palette.foreground, fontSize: 14 },
});
