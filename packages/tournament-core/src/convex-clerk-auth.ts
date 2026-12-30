import { ConvexProviderWithAuth } from "convex/react";
import type { ComponentProps, ReactNode } from "react";
import {
  createContext,
  createElement,
  useCallback,
  useEffect,
  useContext,
  useMemo,
  useState,
} from "react";

// The slice of Clerk's useAuth the Convex handshake reads — the shape
// convex/react-clerk's ConvexProviderWithClerk accepts, so the web and Expo
// Clerk SDKs' useAuth both fit.
export type ClerkUseAuth = () => {
  userId?: string | null;
  isLoaded: boolean;
  isSignedIn: boolean | undefined;
  getToken: (options: {
    template?: "convex";
    skipCache?: boolean;
  }) => Promise<string | null>;
  orgId: string | undefined | null;
  orgRole: string | undefined | null;
  sessionClaims: Record<string, unknown> | undefined | null;
};

type ConvexAuthClient = ComponentProps<typeof ConvexProviderWithAuth>["client"];

const TokenContext = createContext<(() => Promise<string | null>) | null>(null);

export function usePlayerToken() {
  const getToken = useContext(TokenContext);
  if (!getToken)
    throw new Error("Player writes require ConvexClerkAuthProvider");
  return getToken;
}

// Keep SSR, subscriptions and one-shot writes on the same Clerk token.
// A JWT audience can be a single string or a list.
export function convexTokenOptions(audience: unknown) {
  return audience === "convex" ||
    (Array.isArray(audience) && audience.includes("convex"))
    ? {}
    : { template: "convex" as const };
}

const RestartConvexAuthContext = createContext<(() => void) | null>(null);

// convex/react-clerk's ConvexProviderWithClerk, plus a way to restart the
// Convex handshake without a page load.
//
// convex-react runs the handshake — fetch a Clerk token, send it, wait for
// the server's verdict — once per `setAuth`, and ConvexProviderWithAuth calls
// `setAuth` only when the provider's signed-in flag or its token fetcher
// changes. A handshake that ends without a verified identity (the server
// refused the token, twice over with a fresh one, or Clerk's getToken threw
// and the fetcher answered null) settles the client on `unauthenticated` and
// it never tries again, while Clerk still reports a signed-in user. Nothing
// short of a new `setAuth` recovers, and signing in again cannot cause one:
// the Clerk session is already live, so the provider's flag never changes.
//
// The restart handle bumps a counter the token fetcher closes over, so its
// identity changes and ConvexProviderWithAuth tears the old auth down
// (clearAuth, readiness back to `pending`) and runs `setAuth` afresh. That is
// its documented contract: "If the useAuth prop function updates causing a
// rerender then auth state will transition to loading and the
// fetchAccessToken() function called again."
export function ConvexClerkAuthProvider({
  children,
  client,
  useAuth,
}: {
  children: ReactNode;
  client: ConvexAuthClient;
  useAuth: ClerkUseAuth;
}) {
  const auth = useAuth();
  const tokenOptions = convexTokenOptions(auth.sessionClaims?.aud);
  const playerToken = useCallback(
    () => auth.getToken({ ...tokenOptions, skipCache: false }),
    // `auth` and `tokenOptions` are new objects on every render. These are the
    // parts that should change the token callback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      auth.getToken,
      auth.userId,
      auth.orgId,
      auth.orgRole,
      tokenOptions.template,
    ],
  );
  const [attempt, setAttempt] = useState(0);
  const restart = useCallback(() => setAttempt((n) => n + 1), []);
  const useAuthForConvex = useMemo(
    () => convexAuthHook(useAuth, attempt),
    [useAuth, attempt],
  );
  return createElement(
    RestartConvexAuthContext.Provider,
    { value: restart },
    createElement(
      ConvexProviderWithAuth,
      { client, useAuth: useAuthForConvex },
      createElement(TokenContext.Provider, { value: playerToken }, children),
    ),
  );
}

// Restarts the Convex auth handshake (see ConvexClerkAuthProvider). Readiness
// reads `pending` until the server's new verdict lands, so the viewer auth
// gate shows its checking state rather than a flash of anything else.
export function useRestartConvexAuth(): () => void {
  const restart = useContext(RestartConvexAuthContext);
  if (restart === null) {
    throw new Error(
      "useRestartConvexAuth needs a ConvexClerkAuthProvider ancestor",
    );
  }
  return restart;
}

// Mirrors convex/react-clerk's adapter. Clerk's native Convex integration
// stamps session tokens with aud "convex"; otherwise the `convex` JWT
// template is used. A thrown getToken reads as "no token" (null), which the
// client reports as unauthenticated rather than as an error — the same
// signal as a refused token, hence the gate's `unverified` wording. That
// includes Clerk's ClerkOfflineError, thrown once its own retries (about 15
// seconds) give up on a disconnected browser.
function convexAuthHook(useAuth: ClerkUseAuth, attempt: number) {
  return function useAuthForConvex() {
    const auth = useAuth();
    const { isLoaded, isSignedIn, userId, orgId, orgRole } = auth;
    // A direct account switch can leave isSignedIn true. Invalidate the
    // previous Convex verdict synchronously while the new handshake starts.
    const [previousUser, setPreviousUser] = useState(userId);
    useEffect(() => setPreviousUser(userId), [userId]);
    const loading =
      !isLoaded || (isSignedIn && !!previousUser && previousUser !== userId);
    const tokenOptions = convexTokenOptions(auth.sessionClaims?.aud);
    const fetchAccessToken = useCallback(
      async ({ forceRefreshToken }: { forceRefreshToken: boolean }) => {
        try {
          return await auth.getToken({
            ...tokenOptions,
            skipCache: forceRefreshToken,
          });
        } catch {
          return null;
        }
      },
      // Only the auth context Clerk wants to be reactive, plus the restart
      // handle. getToken is deliberately left out, as in convex/react-clerk:
      // Clerk Expo's useAuth is not memoized, and getToken reads the live
      // session at call time, so a stale closure is harmless.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [userId, orgId, orgRole, tokenOptions.template, attempt],
    );
    return useMemo(
      () => ({
        isLoading: !!loading,
        isAuthenticated: !loading && !!isSignedIn,
        fetchAccessToken,
      }),
      [loading, isSignedIn, fetchAccessToken],
    );
  };
}
