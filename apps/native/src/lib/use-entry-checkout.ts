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

type Target = {
  orderId?: string;
  previousOrderId?: string;
  cancelledFiling?: string;
  admissionRevision?: string;
  offerExpiresAt?: number;
};

function expired(deadline?: number) {
  return deadline !== undefined && Date.now() >= deadline;
}

// The query clock rounds to minutes. Offers have exact deadlines and the
// expiry sweep need not have reached the registration yet.
export function useOfferExpired(deadline?: number) {
  const [elapsed, setElapsed] = useState<number>();
  useLayoutEffect(() => {
    if (deadline === undefined) return;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(timer);
      const remaining = deadline - Date.now();
      if (remaining <= 0) setElapsed(deadline);
      else timer = setTimeout(refresh, Math.min(remaining, 86_400_000));
    };
    refresh();
    const wake = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => {
      clearTimeout(timer);
      wake.remove();
    };
  }, [deadline]);
  return deadline !== undefined && elapsed === deadline;
}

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
  const pending = useRef<(Target & { sent: boolean }) | null>(null);
  // A first filing may acquire its order before the HTTP response arrives.
  // Once observed, never hand off a different or closed order.
  useLayoutEffect(() => {
    const request = pending.current;
    if (!request) return;
    // Re-entry moves a cancelled filing to pending and rotates its
    // revision. Only a sent first filing can adopt the new order. Its ID
    // must still match the authenticated response before the browser opens.
    if (request.sent && !request.orderId && target?.orderId) {
      request.orderId = target.orderId;
      request.admissionRevision = target.admissionRevision;
    }
    if (
      !target ||
      (!request.orderId &&
        (request.previousOrderId !== target.previousOrderId ||
          request.cancelledFiling !== target.cancelledFiling)) ||
      request.admissionRevision !== target.admissionRevision ||
      request.orderId !== target.orderId
    ) {
      pending.current = null;
      setError(
        "Checkout wasn’t opened. Check your registration before retrying.",
      );
    }
  }, [target]);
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

  async function pay(
    args: Parameters<typeof start>[0],
    openEvent?: () => void,
  ) {
    if (
      !target ||
      expired(target.offerExpiresAt) ||
      !enabled ||
      !subject ||
      AppState.currentState !== "active" ||
      !beginCheckoutRequest()
    )
      return;
    const request = { ...target, sent: false };
    pending.current = request;
    setError(undefined);
    try {
      const result = await start(args, () => {
        if (
          pending.current !== request ||
          AppState.currentState !== "active" ||
          expired(request.offerExpiresAt)
        )
          return false;
        // Only after the authenticated HTTP action starts can an observed
        // order be the one created by this filing.
        request.sent = true;
        return true;
      });
      if (pending.current !== request || result.kind === "registered") return;
      if (
        expired(request.offerExpiresAt) ||
        (request.orderId && request.orderId !== result.appOrderId)
      )
        throw new Error();
      if (!result.appReturnId || AppState.currentState !== "active")
        throw new Error();
      openCheckoutBrowser(code, subject, result.appReturnId, result.url);
      if (!retry) {
        // Replace Join (and remove Scan) before pushing the payment screen.
        // Both the system Back gesture and Back to event then reach the event.
        openEvent?.();
        router.push({
          pathname: "/tournaments/[code]/payment",
          params: {
            code,
            ...(args.inviteCode && { invite: args.inviteCode }),
          },
        });
      }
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
  return {
    pay,
    error,
    busy,
    disabled: !target || !enabled || busy || !!browser,
  };
}
