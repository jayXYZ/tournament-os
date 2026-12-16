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
  const [code, setCode] = useState<string>();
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
  const setCode = useContext(SetTournamentCode);
  const router = useRouter();
  // On cold links the root navigator may still be mounting. Expo waits
  // for it to load before running a focus effect that can set params.
  useFocusEffect(
    useCallback(() => {
      if (!code) return;
      setCode(code);
      router.setParams({ code: undefined });
    }, [code, setCode, router]),
  );
  return code || tournament;
}
