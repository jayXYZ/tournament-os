import * as WebBrowser from "expo-web-browser";
import { AppState, Platform } from "react-native";
import { useSyncExternalStore } from "react";

export function nativeCheckoutEnabled() {
  return (
    process.env.EXPO_PUBLIC_NATIVE_ENTRY_CHECKOUT === "sandbox" &&
    (Platform.OS === "ios" || Platform.OS === "android")
  );
}

// One system browser. Only this attempt's close, foreground or deep link
// can release it. No URL or account token goes into navigation state,
// and the only grant that does is the event's shared invite.
type Browser = {
  code: string;
  subject: string;
  attempt: string;
  close: (dismiss: boolean) => void;
};
let snapshot: {
  browser: Browser | null;
  requesting: boolean;
  revision: number;
} = {
  browser: null,
  requesting: false,
  revision: 0,
};
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function publish(browser: Browser | null, requesting = false) {
  snapshot = {
    browser,
    requesting,
    revision: snapshot.revision + (requesting ? 0 : 1),
  };
  for (const notify of listeners) notify();
}
export function useCheckoutBrowser() {
  return useSyncExternalStore(subscribe, () => snapshot);
}

// Keep the lock across route changes until the server answers, even if
// Back disposes the component that sent the request.
export function beginCheckoutRequest() {
  if (snapshot.browser || snapshot.requesting) return false;
  publish(null, true);
  return true;
}

export function finishCheckoutRequest() {
  if (snapshot.requesting) publish(null);
}

export function openCheckoutBrowser(
  code: string,
  subject: string,
  attempt: string,
  url: string,
) {
  if (snapshot.browser || !/^https:\/\/checkout\.stripe\.com\//.test(url)) {
    throw new Error("Unavailable checkout");
  }

  let leftApp = false;
  const subscription =
    Platform.OS === "android"
      ? AppState.addEventListener("change", (state) => {
          if (state === "background") leftApp = true;
          if (state === "active" && leftApp) browser.close(false);
        })
      : null;
  const browser: Browser = {
    code,
    subject,
    attempt,
    close(dismiss) {
      if (snapshot.browser !== browser) return;
      subscription?.remove();
      publish(null);
      if (dismiss && Platform.OS === "ios") {
        void WebBrowser.dismissBrowser().catch(() => {});
      }
    },
  };
  publish(browser);
  // Android resolves on *open*. iOS resolves when Safari closes. Even
  // presentation failures just return us to the live order and retry.
  void WebBrowser.openBrowserAsync(url).then(
    (result) => {
      if (result.type !== "opened") browser.close(false);
    },
    () => browser.close(false),
  );
}

// Expo Router already listens for incoming links. The initiating screen
// pushed the status page once. Consume warm returns here, including late
// duplicates after Back, without pushing it again. Cold starts can open a
// status lookup without a local attempt.
export function paymentIntent(path: string, initial: boolean) {
  const match =
    /^paperpairings:\/\/\/?tournaments\/([0-9A-HJKMNP-TV-Z]{6})\/payment(?:\?attempt=([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})(?:&cancelled=true)?)?$/.exec(
      path,
    );
  if (!match) {
    // Expo resolves alternate scheme separators, user info, dot segments
    // and escaped path components. Reserve the whole tournament payment
    // path family so none can push a second screen with arbitrary params.
    try {
      const url = new URL(path, "https://local.invalid/");
      const route = decodeURIComponent(url.hostname + url.pathname)
        .trim()
        .replace(/[\t\r\n]/g, "")
        .replaceAll("\\", "/");
      if (!/(?:^|\/)tournaments\/.*\/payment(?:[/?#]|$)/i.test(route))
        return path;
    } catch {
      // Invalid path escapes cannot be safely routed.
      return initial ? "/" : null;
    }
    return initial ? "/" : null;
  }
  const [, code, attempt] = match;
  if (!nativeCheckoutEnabled()) return initial ? "/" : null;
  if (initial) return `/tournaments/${code}/payment`;
  const { browser } = snapshot;
  if (browser?.code === code && browser.attempt === attempt)
    browser.close(true);
  return null;
}
