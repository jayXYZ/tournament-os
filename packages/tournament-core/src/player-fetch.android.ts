// Use React Native's XHR-backed fetch for the Convex HTTP transaction.
// Keep requests on NetworkingModule, where the Android app marks mutation
// bodies one-shot, even when Expo replaces the default fetch implementation.
import { xhrFetch } from "./xhr-fetch";
export const playerFetch: typeof fetch = (url, options) =>
  typeof url === "string" &&
  (url.endsWith("/api/mutation") || url.endsWith("/api/query"))
    ? xhrFetch(url, options)
    : fetch(url, options);
