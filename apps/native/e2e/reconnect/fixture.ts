// Only this isolated Metro project substitutes Clerk and route context.
import { createContext, useContext, useMemo, useEffect } from "react";
export const Player = createContext(1);
export const url = "http://127.0.0.1:49903";

export async function loadFixture(player = 1) {
  const response = await fetch(
    url + (player === 2 ? "/fixture/2" : "/fixture"),
    { method: "POST" },
  );
  if (!response.ok) throw Error("Start the local reconnect fixture first");
  return (await response.json()) as {
    code: string;
    deck: boolean;
    secondCode?: string;
    token: string;
  };
}

export function useAuth() {
  const player = useContext(Player);
  return useMemo(
    () => ({
      isSignedIn: true,
      isLoaded: true,
      userId: "Player" + player,
      sessionId: "local" + player,
      getToken: async () => (await loadFixture(player)).token,
      orgId: null,
      orgRole: null,
      sessionClaims: null,
    }),
    [player],
  );
}
export const useUser = () => ({ user: { id: useAuth().userId } });
export const useIsFocused = () => true;
const navigation = { setOptions() {} };
export const useNavigation = () => navigation;
export type Params = { scope?: "event" | "account"; code?: string };
export const Route = createContext<{
  params: Params;
  router: {
    navigate: (route: { params: Params }) => void;
    back: () => void;
    canGoBack: () => boolean;
  };
} | null>(null);
export const useRouter = () => useContext(Route)?.router ?? {};
export const useLocalSearchParams = () => useContext(Route)?.params ?? {};
export const useFocusEffect = (effect: () => void) =>
  useEffect(effect, [effect]);
export const useClerk = () => ({});
export const permission = async () => "unavailable";
export const binding = async () => null;
export const syncDevice = async () => {
  throw Error("No device enrollment in the audit");
};
