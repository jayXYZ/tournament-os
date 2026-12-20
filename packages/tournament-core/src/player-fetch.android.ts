// Use React Native's XHR-backed fetch for the Convex HTTP transaction.
// Expo SDK 56's default fetch bypasses NetworkingModule, where the Android
// app marks mutation bodies one-shot. RN 0.85 ships this polyfill.
import { xhrFetch } from "./xhr-fetch";
export const playerFetch: typeof fetch = (url, options) =>
  typeof url === "string" &&
  (url.endsWith("/api/mutation") || url.endsWith("/api/query"))
    ? xhrFetch(url, options)
    : fetch(url, options);
