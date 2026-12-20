// Fixed synthetic identity per isolated Playwright context.
const { userId, token } = window.session;
export const useAuth = () => ({
  userId,
  isSignedIn: !!userId,
  sessionClaims: userId ? { aud: "convex" } : null,
  isLoaded: true,
  getToken: async () => token,
});
export const auth = useAuth;
export const useUser = () => ({
  user: userId
    ? {
        firstName: userId,
        primaryEmailAddress: { emailAddress: userId + "@field.invalid" },
      }
    : null,
});
export const useClerk = () => ({});
export const ClerkProvider = ({ children }) => children;
export const SignIn = () => null,
  SignUp = SignIn,
  getCookie = SignIn;
export const createServerFn = () => ({ handler: (f) => f });
export const createIsomorphicFn = () => ({
  server: () => ({ client: (f) => f }),
});
