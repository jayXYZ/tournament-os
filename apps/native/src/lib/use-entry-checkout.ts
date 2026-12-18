import { useLiveEntryCheckout } from "@paper-pairings/core";
import { usePlayerConnection } from "./player-connection";
import { ConvexError } from "convex/values";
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

type Target = { orderId?: string; admissionRevision?: string };

// A double tap can arrive before React disables the button. A change of
// screen or account during the request must invalidate the handoff too.
export function useEntryCheckout(
  code: string,
  target: Target | null,
  retry = false,
) {
  const { live, scope: viewer, subject } = usePlayerConnection();
  const focused = useIsFocused();
  const router = useRouter();
  const start = useLiveEntryCheckout(subject);
  const { browser, requesting: busy } = useCheckoutBrowser();
  const [error, setError] = useState<string>();
  const pending = useRef<Target | null>(null);
  // A first filing may acquire its order before the HTTP response arrives.
  // Once observed, never hand off a different or closed order.
  useLayoutEffect(() => {
    const request = pending.current;
    if (!request) return;
    if (
      !target ||
      request.admissionRevision !== target.admissionRevision ||
      (request.orderId && request.orderId !== target.orderId)
    ) {
      pending.current = null;
    } else if (target.orderId) {
      request.orderId = target.orderId;
    }
  });
  const enabled = nativeCheckoutEnabled() && live && !!subject && focused;
  const scope = JSON.stringify([code, viewer, enabled]);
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

  async function pay(args: Parameters<typeof start>[0]) {
    if (
      !target ||
      !enabled ||
      !subject ||
      AppState.currentState !== "active" ||
      !beginCheckoutRequest()
    )
      return;
    const request = { ...target };
    pending.current = request;
    setError(undefined);
    try {
      const result = await start(
        args,
        () => pending.current === request && AppState.currentState === "active",
      );
      if (pending.current !== request || result.kind === "registered") return;
      if (request.orderId && request.orderId !== result.appOrderId) return;
      if (!result.appReturnId || AppState.currentState !== "active")
        throw new Error();
      openCheckoutBrowser(code, subject, result.appReturnId, result.url);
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
