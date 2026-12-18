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
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { AppState } from "react-native";
import { useAppAuth } from "./use-app-auth";

type Connection = {
  live: boolean;
  // Only retain mounted editors across a transport gap for this verified session.
  scope: string | null;
  subject: string | null;
  status:
    | "connecting"
    | "offline"
    | "checking"
    | "unverified"
    | "failed"
    | "live";
  retry: () => void;
};
const PlayerConnection = createContext<Connection | null>(null);

export function usePlayerConnection() {
  const connection = useContext(PlayerConnection);
  const waiting = useContext(WaitingForRead);
  if (!connection) throw new Error("Missing PlayerConnectionProvider");
  return waiting && connection.live
    ? { ...connection, live: false, status: "checking" as const }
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
  // Convex clears auth itself on a failed refresh. An anonymous reply
  // proves this socket still works. Restart once on that reply or when
  // a new socket opens. Further probes keep the same deadline.
  const [attempt, setAttempt] = useState<number>();
  const [expired, setExpired] = useState(false);
  const probeFailed =
    probing &&
    (result.status === "error" || (mismatch && result.data !== null));
  const recovering =
    needsAuth &&
    isWebSocketConnected &&
    !probeFailed &&
    (!probing ||
      attempt === connectionCount ||
      (result.status === "success" && result.data === null));
  const socket = recovering ? connectionCount : undefined;
  if (attempt !== socket) {
    setAttempt(socket);
    setExpired(false);
  }
  useEffect(() => {
    if (socket === undefined) return;
    restart();
    const timer = setTimeout(() => setExpired(true), 8000);
    return () => clearTimeout(timer);
  }, [socket, restart]);
  let status: Connection["status"];
  if (!isWebSocketConnected)
    status = connectionCount ? "offline" : "connecting";
  else if (recovering) status = expired ? "unverified" : "checking";
  else if (probing && result.status === "pending") status = "checking";
  else if (gate === "unverified" || (subject && mismatch))
    status = "unverified";
  else if (result.status === "error") status = "failed";
  // clearAuth may still be propagating the first time we observe sign-out.
  else if (!identity || mismatch || result.status !== "success")
    status = "checking";
  else status = "live";

  const live = status === "live";
  const retain =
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
  function retry() {
    setWake((n) => n + 1);
    if (!probing && !recovering && (!identity || mismatch)) restart();
  }
  return (
    <PlayerConnection value={{ live, scope, subject, status, retry }}>
      {children}
    </PlayerConnection>
  );
}
