import { WaitingForRead } from "./mounted-read";
import { useAuth } from "@clerk/expo";
import { api } from "@paper-pairings/backend/convex/_generated/api";
import { useRestartConvexAuth, useViewerAuthGate } from "@paper-pairings/core";
import {
  useConvexConnectionState,
  useQuery_experimental as useObservation,
} from "convex/react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { AppState } from "react-native";
import { useAppAuth } from "./use-app-auth";

// How long a return from the background may keep the app live while the
// viewer is checked again. A healthy socket answers in one round trip. One that
// died unnoticed in the background never does, and what it last sent goes stale.
export const RECHECK_MS = 3000;

type Connection = {
  live: boolean;
  // Live on an earlier answer, with a new check under way since the app came
  // back. Screens stay up. Anything that would treat what it shows as news, or
  // take money for it, waits for the answer.
  rechecking: boolean;
  // Only retain mounted editors across a transport gap for this verified session.
  scope: string | null;
  subject: string | null;
  status:
    "connecting" | "offline" | "checking" | "unverified" | "failed" | "live";
  retry: () => void;
};
const PlayerConnection = createContext<Connection | null>(null);

export function usePlayerConnection() {
  const connection = useContext(PlayerConnection);
  const waiting = useContext(WaitingForRead);
  if (!connection) throw new Error("Missing PlayerConnectionProvider");
  return waiting && connection.live
    ? {
        ...connection,
        live: false,
        rechecking: false,
        status: "checking" as const,
      }
    : connection;
}

export function PlayerConnectionProvider({
  children,
}: {
  children: ReactNode;
}) {
  const { userId, sessionId, isSignedIn } = useAuth();
  const appAuth = useAppAuth();
  const gate = useViewerAuthGate(appAuth);
  const restart = useRestartConvexAuth();
  const { connectionCount, isWebSocketConnected } = useConvexConnectionState();
  const subject = isSignedIn && userId ? userId : null;
  const session =
    subject && sessionId && appAuth.user && !appAuth.loading
      ? JSON.stringify([subject, sessionId])
      : null;
  const identity =
    gate === "ready" && session
      ? session
      : gate === "signedOut" && !subject
        ? "public"
        : null;

  // A connected socket can still be displaying its previous query results.
  // Subscribe with a never-reused key after every reconnect, session change
  // or signed-in foreground return. Convex updates active queries in one transition.
  // Only the foreground return can stay live meanwhile (rechecking, below).
  const [wake, setWake] = useState(0);
  useEffect(() => {
    // iOS can go inactive for a permission prompt or Face ID. Only a
    // background trip warrants a new read, including background → inactive → active.
    let backgrounded = AppState.currentState === "background";
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "background") backgrounded = true;
      if (state === "active" && backgrounded) {
        backgrounded = false;
        if (subject) setWake((n) => n + 1);
      }
    });
    return () => sub.remove();
  }, [subject]);
  const [verified, setVerified] = useState<{
    scope: string;
    connection: number;
  } | null>(null);
  // A scheduled token refresh can fail while the socket is offline. Keep
  // only this mounted Clerk session and restart auth once on the next socket.
  const sameSession = session !== null && session === verified?.scope;
  // A token request can fail before the websocket notices a radio outage.
  // Probe the original socket with a new, public identity observation.
  // A reply can deny access, but cannot restore it without a verified token.
  const needsAuth = sameSession && gate !== "ready";
  const probing = needsAuth && connectionCount === verified?.connection;
  const key = JSON.stringify([
    identity,
    connectionCount,
    wake,
    isWebSocketConnected,
  ]);
  const [last, setLast] = useState({ key, observation: 1 });
  const observation =
    last.key === key ? last.observation : last.observation + 1;
  if (last.key !== key) setLast({ key, observation });
  const result = useObservation({
    query: api.users.viewerSubject,
    args:
      (identity || probing) && isWebSocketConnected ? { observation } : "skip",
  });
  const mismatch =
    (identity !== null || probing) &&
    result.status === "success" &&
    result.data !== subject;
  // Convex clears auth on refresh failure and can replace sockets during
  // token rejection. Allow one attempt on the original socket after an
  // anonymous probe, then one final attempt across all replacement sockets.
  // A ready token alone cannot reset the budget before the subject matches.
  type Attempt = "original" | "replacement";
  const [attempt, setAttempt] = useState<Attempt>();
  const [expired, setExpired] = useState<Attempt>();
  const matched =
    isWebSocketConnected &&
    identity !== null &&
    result.status === "success" &&
    !mismatch;
  const denied =
    (probing || identity !== null) &&
    (result.status === "error" ||
      (mismatch && (!probing || result.data !== null)));
  let recovery = attempt;
  if (!sameSession || matched || denied) recovery = undefined;
  else if (!isWebSocketConnected && attempt === "original")
    recovery = undefined;
  else if (needsAuth && isWebSocketConnected) {
    if (!probing) recovery = "replacement";
    else if (result.status === "success" && result.data === null)
      recovery = "original";
  }
  if (attempt !== recovery) {
    setAttempt(recovery);
    setExpired(undefined);
  }
  useEffect(() => {
    if (!recovery) return;
    restart();
    const timer = setTimeout(() => setExpired(recovery), 8000);
    return () => clearTimeout(timer);
  }, [recovery, restart]);
  const timedOut = recovery !== undefined && expired === recovery;
  // A return from the background on the socket that verified this session
  // keeps the app live while the new observation is pending. `trusted` ends
  // with any other answer, gap or delay, and only a match restores it, so
  // repeated returns can't extend it and nothing already torn down comes back.
  const [trusted, setTrusted] = useState(false);
  const rechecking =
    trusted &&
    sameSession &&
    identity === session &&
    isWebSocketConnected &&
    connectionCount === verified.connection &&
    result.status === "pending";
  if (trusted !== (matched || rechecking)) setTrusted(matched);
  useEffect(() => {
    if (!rechecking) return;
    const timer = setTimeout(() => setTrusted(false), RECHECK_MS);
    return () => clearTimeout(timer);
  }, [rechecking]);
  let status: Connection["status"];
  if (!isWebSocketConnected)
    status = connectionCount ? "offline" : "connecting";
  else if (recovery) status = timedOut ? "unverified" : "checking";
  else if (probing && result.status === "pending") status = "checking";
  else if (gate === "unverified" || (subject && mismatch))
    status = "unverified";
  else if (result.status === "error") status = "failed";
  // clearAuth may still be propagating the first time we observe sign-out.
  else if (
    !identity ||
    mismatch ||
    (result.status !== "success" && !rechecking)
  )
    status = "checking";
  else status = "live";

  const live = status === "live";
  const retain =
    !timedOut &&
    (status === "checking" || status === "offline") &&
    (identity === verified?.scope || sameSession);
  const scope = live ? identity : retain ? (verified?.scope ?? null) : null;
  if (
    live &&
    scope &&
    (verified?.scope !== scope || verified.connection !== connectionCount)
  )
    setVerified({ scope, connection: connectionCount });
  else if (!scope && verified) setVerified(null);
  const restarts = !probing && !recovery && (!identity || mismatch);
  const retry = useCallback(() => {
    setWake((n) => n + 1);
    if (restarts) restart();
  }, [setWake, restarts, restart]);
  // Every screen reads this, including the ones behind other tabs.
  const connection = useMemo(
    () => ({ live, rechecking, scope, subject, status, retry }),
    [live, rechecking, scope, subject, status, retry],
  );
  return <PlayerConnection value={connection}>{children}</PlayerConnection>;
}
