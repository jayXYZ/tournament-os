// Fixed synthetic identity per isolated Playwright context.
const { userId, token } = window.session;
export const useAuth = () => ({
  userId,
  isSignedIn: !!userId,
  sessionClaims: userId ? { aud: "convex" } : null,
  isLoaded: true,
  getToken: async () => token,
});
export const useUser = () => ({
  user: userId
    ? {
        id: userId,
        firstName: userId,
        primaryEmailAddress: { emailAddress: userId + "@field.invalid" },
      }
    : null,
});
export const useClerk = () => ({});
export const ClerkProvider = ({ children }) => children;
// The synthetic accounts skip choosing a player name.
export const AccountSetup = () => null;
export const SignIn = () => null,
  SignUp = SignIn,
  getCookie = SignIn;
export const createIsomorphicFn = () => ({
  server: () => ({ client: (f) => f }),
});
