import { isClerkAPIResponseError, useAuth, useClerk } from "@clerk/expo";
import {
  Redirect,
  useLocalSearchParams,
  useNavigation,
  useRouter,
} from "expo-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { UnverifiedViewerActions } from "@/components/unverified-viewer-actions";
import { runSessionLink } from "@/lib/dev-session";
import { palette } from "@/lib/palette";
import { usePlayerConnection } from "@/lib/player-connection";

// Session links for automated test runs, in development builds only (see
// "Headless sign-in for test runs" in apps/native/README.md). Sign-in here is
// Google OAuth through AuthView, which a test runner cannot drive, so the
// runner mints a Clerk sign-in ticket with the Backend API and opens
//
//   paperpairings://dev/sign-in?ticket=<ticket>
//
// which ends any current session, redeems the ticket, waits until Convex
// answers for the new session, and closes this screen, returning to the screen
// the link opened over (home when there is none), and
//
//   paperpairings://dev/sign-out
//
// which ends the session the same way. A release build sends either link
// home rather than leaving a stray link on a dead-end screen. The ticket is
// a credential: it is never logged, stored, or shown, and leaving this
// screen drops it from the navigation state.
export default function DevSessionLink() {
  // A single expression, so release bundles drop DevSession.
  return __DEV__ ? <DevSession /> : <Redirect href="/" />;
}

// What came of a link: the session a sign-in made, which is then checked with
// the server, or a reason to close or stay.
type Outcome = {
  link: string;
  sessionId?: string;
  done?: true;
  failure?: string;
};

function DevSession() {
  const { action, ticket } = useLocalSearchParams<{
    action: string;
    ticket?: string;
  }>();
  const { isLoaded, sessionId } = useAuth();
  const { live, subject, status: connection } = usePlayerConnection();
  const clerk = useClerk();
  const router = useRouter();
  const navigation = useNavigation();
  // The link this screen last acted on. A second session link re-renders
  // this screen rather than mounting a new one when expo-router keeps the
  // route (it is keyed on `action`), so the guard is per link, not per
  // mount: a link with a new ticket after a failed one still runs. Held in
  // memory only, like the route params it copies.
  const handled = useRef<string | null>(null);
  const link = `${action}:${ticket ?? ""}`;
  const invalid =
    action !== "sign-in" && action !== "sign-out"
      ? `Unknown session link: ${action}`
      : action === "sign-in" && !ticket
        ? "Sign-in link has no ticket."
        : null;
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // An earlier link's outcome says nothing about this one.
  const result = outcome?.link === link ? outcome : null;

  useEffect(() => {
    if (!isLoaded || invalid || handled.current === link) {
      return;
    }
    handled.current = link;
    // A later link can reuse this screen while this one is still running.
    // The session can also end just before the link reports it made one.
    const settle = (next: Omit<Outcome, "link">) => {
      if (handled.current !== link) return;
      setOutcome((last) =>
        last?.link === link && (last.done || last.failure)
          ? last
          : { link, ...next },
      );
    };
    const fail = (error: unknown) =>
      settle({
        failure: `Session link failed: ${
          isClerkAPIResponseError(error)
            ? (error.errors[0]?.longMessage ?? error.message)
            : error instanceof Error
              ? error.message
              : "unknown error"
        }`,
      });
    runSessionLink(
      clerk,
      action === "sign-in" ? (ticket ?? null) : null,
      (error) => (error === undefined ? settle({ done: true }) : fail(error)),
    ).then(
      (created) => settle(created ? { sessionId: created } : { done: true }),
      fail,
    );
  }, [isLoaded, invalid, link, action, ticket, clerk]);

  // Clerk activating a session doesn't mean Convex accepts its token. `live`
  // is the server naming this account, which home waits for too. It is also
  // true when signed out, or while Clerk wants more from the session, and
  // `subject` is null then.
  const created = result?.sessionId;
  const active = created !== undefined && created === sessionId;
  const finished = result?.done || (active && subject !== null && live);
  useEffect(() => {
    if (!finished) return;
    // Closes this screen, not whatever is on top: a link that arrived
    // while the session was changing may have pushed a screen above it,
    // and router.back() would pop that one instead. A POP aimed at this
    // stack carries this screen's key as its source (the screen's own
    // dispatch adds it), which the stack router removes wherever it sits.
    const stack = navigation.getState();
    if (stack !== undefined && navigation.canGoBack()) {
      navigation.dispatch({
        type: "POP",
        payload: { count: 1 },
        target: stack.key,
      });
    } else {
      router.replace("/");
    }
  }, [finished, navigation, router]);

  if (!created || finished) {
    return <Status text={invalid ?? result?.failure ?? "Working…"} />;
  }
  // Only while the session is active. Before that, or while it is being
  // restored, the connection describes someone else. Signing out goes through
  // the link: Clerk's own does nothing after a stale response.
  return active && (connection === "unverified" || connection === "failed") ? (
    <Status text="Signed in, but the server couldn’t confirm the session.">
      <UnverifiedViewerActions
        onSignOut={() => runSessionLink(clerk, null, () => {})}
      />
    </Status>
  ) : (
    <Status text="Checking the new session…" />
  );
}

function Status({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.body}>
        <Text style={styles.text}>{text}</Text>
        {children}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: palette.background },
  body: { flex: 1, justifyContent: "center", gap: 24, paddingHorizontal: 24 },
  text: { color: palette.mutedForeground, fontSize: 15 },
});
