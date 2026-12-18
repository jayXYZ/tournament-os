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
  if (!connection) throw new Error("Missing PlayerConnectionProvider");
  return connection;
}

export function PlayerConnectionProvider({
  children,
}: {
  children: ReactNode;
}) {
  const { userId, sessionId, isSignedIn } = useAuth();
  const gate = useViewerAuthGate(useAppAuth());
  const restart = useRestartConvexAuth();
  const { connectionCount, isWebSocketConnected } = useConvexConnectionState();
  const subject = isSignedIn && userId ? userId : null;
  const identity =
    gate === "ready" && subject && sessionId
      ? JSON.stringify([subject, sessionId])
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
    args: identity && isWebSocketConnected ? { observation } : "skip",
  });
  const mismatch = result.status === "success" && result.data !== subject;
  const status = !isWebSocketConnected
    ? connectionCount
      ? "offline"
      : "connecting"
    : gate === "unverified" || mismatch
      ? "unverified"
      : result.status === "error"
        ? "failed"
        : !identity || result.status !== "success"
          ? "checking"
          : "live";
  const live = status === "live";
  const [verified, setVerified] = useState<string | null>(null);
  const scope = live
    ? identity
    : (status === "checking" || status === "offline") && identity === verified
      ? verified
      : null;
  if (scope !== verified) setVerified(scope);
  function retry() {
    setWake((n) => n + 1);
    if (!identity || mismatch) restart();
  }
  return (
    <PlayerConnection value={{ live, scope, subject, status, retry }}>
      {children}
    </PlayerConnection>
  );
}
