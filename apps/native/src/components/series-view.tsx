import { describeSession, suspendedSessions } from "@paper-pairings/core";
import type { SeriesPage } from "@paper-pairings/core";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { ui } from "@/components/player/controls";
import { Sessions } from "@/components/series-sessions";
import { useClientClock } from "@/lib/client-clock";
import { palette } from "@/lib/palette";

// The native twin of the web's series page (CONTEXT.md "Series"): the
// viewer's own seats, the session with room, then the rest. An on-demand event's
// open line has a page of its own (join-event-view.tsx).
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

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: palette.background },
  content: { padding: 20, gap: 20 },
});
