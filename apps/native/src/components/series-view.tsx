import { describeSession, suspendedSessions } from "@paper-pairings/core";
import type { SeriesPage, SeriesSession } from "@paper-pairings/core";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { ui } from "@/components/player/controls";
import { useClientClock } from "@/lib/client-clock";
import { formatCents, formatEventStart } from "@/lib/format";
import { palette } from "@/lib/palette";

const lifecycles = {
  setup: "Setup",
  upcoming: "Upcoming",
  in_progress: "In progress",
  completed: "Completed",
  cancelled: "Cancelled",
} as const;

// The native twin of the web's series page (CONTEXT.md "Series"): the
// viewer's own seats, the session with room, then the rest.
export function SeriesView({
  page,
  onOpen,
}: {
  page: SeriesPage;
  onOpen: (publicCode: string) => void;
}) {
  const now = useClientClock();
  const rows = page.sessions.map((session) => ({
    session,
    ...describeSession(session, now, page.suspended),
  }));
  const mine = rows.filter((row) => row.group === "mine");
  const open = rows.filter((row) => row.group === "open");
  const others = rows.filter((row) => row.group === "other");
  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <View>
          <Text accessibilityRole="header" style={ui.title}>
            {page.name}
          </Text>
          {(page.organizationName || !page.organizerReviewed) && (
            <Text style={ui.muted}>
              {[
                page.organizationName && `Hosted by ${page.organizationName}`,
                !page.organizerReviewed && "Unreviewed organizer",
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          )}
        </View>
        <Sessions title="Your sessions" rows={mine} onOpen={onOpen} />
        <Sessions title="Open now" rows={open} onOpen={onOpen} />
        {open.length === 0 && (
          <Text style={ui.muted}>
            {page.suspended
              ? suspendedSessions
              : `No ${mine.length > 0 ? "other " : ""}session has room right now.`}
          </Text>
        )}
        <Sessions title="Other sessions" rows={others} onOpen={onOpen} />
      </ScrollView>
    </SafeAreaView>
  );
}

function Sessions({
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
  screen: { flex: 1, backgroundColor: palette.background },
  content: { padding: 20, gap: 20 },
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
