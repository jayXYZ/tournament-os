// Only this isolated Metro project substitutes Clerk and route context.
export const url = "http://127.0.0.1:49903";

export async function loadFixture() {
  const response = await fetch(url + "/fixture", { method: "POST" });
  if (!response.ok) throw Error("Start the local reconnect fixture first");
  return (await response.json()) as { code: string; token: string };
}

const auth = {
  isSignedIn: true,
  isLoaded: true,
  userId: "Player1",
  sessionId: "local",
  getToken: async () => (await loadFixture()).token,
  orgId: null,
  orgRole: null,
  sessionClaims: null,
};
export const useAuth = () => auth;
export const useUser = () => ({ user: { id: auth.userId } });
export const useIsFocused = () => true;
const navigation = { setOptions() {} };
export const useNavigation = () => navigation;
export const useRouter = () => ({});
