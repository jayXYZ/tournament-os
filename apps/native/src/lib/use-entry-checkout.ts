import { useAuth } from "@clerk/expo";
import { api } from "@paper-pairings/backend/convex/_generated/api";
import { useAction, useConvexConnectionState } from "convex/react";
import { ConvexError } from "convex/values";
import type { FunctionArgs } from "convex/server";
import { useIsFocused, useRouter } from "expo-router";
import { useLayoutEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import {
  beginCheckoutRequest,
  finishCheckoutRequest,
  nativeCheckoutEnabled,
  openCheckoutBrowser,
  useCheckoutBrowser,
} from "./checkout-browser";

const checkout = api.payments.checkout.createEntryCheckout;

// A double tap can arrive before React disables the button. A change of
// screen or account during the request must invalidate the handoff too.
export function useEntryCheckout(code: string, retry = false) {
  const { userId, sessionId, isSignedIn } = useAuth();
  const focused = useIsFocused();
  const { isWebSocketConnected } = useConvexConnectionState();
  const router = useRouter();
  const start = useAction(checkout);
  const { browser, requesting: busy } = useCheckoutBrowser();
  const [error, setError] = useState<string>();
  const pending = useRef<object | null>(null);
  const enabled =
    nativeCheckoutEnabled() &&
    isSignedIn &&
    userId &&
    focused &&
    isWebSocketConnected;
  const scope = JSON.stringify([code, userId, sessionId, enabled]);
  const [lastScope, setLastScope] = useState(scope);
  if (scope !== lastScope) {
    setLastScope(scope);
    setError(undefined);
  }
  useLayoutEffect(() => {
    return () => {
      pending.current = null;
    };
  }, [scope]);

  async function pay(args: FunctionArgs<typeof checkout>) {
    if (
      !enabled ||
      !userId ||
      AppState.currentState !== "active" ||
      !beginCheckoutRequest()
    )
      return;
    const request = {};
    pending.current = request;
    setError(undefined);
    try {
      const result = await start({
        ...args,
        returnTo: "app",
        expectedSubject: userId,
      });
      if (pending.current !== request || result.kind === "registered") return;
      if (!result.appReturnId || AppState.currentState !== "active")
        throw new Error();
      openCheckoutBrowser(code, userId, result.appReturnId, result.url);
      if (!retry)
        router.push({
          pathname: "/tournaments/[code]/payment",
          params: { code },
        });
    } catch (cause) {
      if (pending.current === request) {
        setError(
          cause instanceof ConvexError && typeof cause.data === "string"
            ? cause.data
            : "Could not open checkout. Check your registration before retrying.",
        );
      }
    } finally {
      pending.current = null;
      finishCheckoutRequest();
    }
  }
  return { pay, error, busy, disabled: !enabled || busy || !!browser };
}
