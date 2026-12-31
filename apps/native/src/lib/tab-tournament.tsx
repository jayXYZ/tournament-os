import { usePlayerConnection } from "@/lib/player-connection";
import {
  useFocusEffect,
  useIsFocused,
  useLocalSearchParams,
  useRouter,
} from "expo-router";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";

const TournamentCode = createContext<string | undefined>(undefined);
const SetTournamentCode = createContext<(code?: string) => void>(() => {});

export function TabTournamentProvider({ children }: { children: ReactNode }) {
  const { scope } = usePlayerConnection();
  const [selection, setSelection] = useState<{
    scope: string | null;
    code?: string;
  }>({ scope });
  if (scope !== selection.scope) setSelection({ scope });
  const setCode = useCallback(
    (code?: string) =>
      setSelection((previous) =>
        previous.scope === scope && previous.code === code
          ? previous
          : { scope, code },
      ),
    [scope],
  );
  const code = scope && selection.scope === scope ? selection.code : undefined;
  return (
    <SetTournamentCode value={setCode}>
      <TournamentCode value={code}>{children}</TournamentCode>
    </SetTournamentCode>
  );
}

// Native tab presses don't carry params. Keep the last focused Home screen's
// event while another tab is active. Returning to the list clears it.
export function usePublishTabTournament(code?: string, enabled = true) {
  const focused = useIsFocused();
  const setCode = useContext(SetTournamentCode);
  useEffect(() => {
    if (focused && enabled) setCode(code);
  }, [focused, code, setCode, enabled]);
}

// A direct link can select a different event. Consume it once so a later
// tab press follows the tournament the player has opened since then.
export function useTabTournament() {
  const { code } = useLocalSearchParams<{ code?: string }>();
  const tournament = useContext(TournamentCode);
  useLinkedTournament(code);
  return code || tournament;
}

// Keep an editor pinned to its route even if the tournament tab changes.
// Only an external link (no scope) should select an event for other tabs.
export function useNotificationTournament() {
  const { code, scope } = useLocalSearchParams<{
    code?: string;
    scope?: string;
  }>();
  useLinkedTournament(scope ? undefined : code, true);
  return scope === "account" ? undefined : code;
}

function useLinkedTournament(code?: string, pin = false) {
  const setCode = useContext(SetTournamentCode);
  const router = useRouter();
  const { scope } = usePlayerConnection();
  // Navigation can become ready before the first verified scope. Consuming
  // the link earlier would lose it when the provider resets its selection.
  useFocusEffect(
    useCallback(() => {
      if (!scope || !code) return;
      setCode(code);
      router.setParams(pin ? { scope: "event" } : { code: undefined });
    }, [scope, code, setCode, router, pin]),
  );
}
