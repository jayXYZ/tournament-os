// React Native uses this polyfill to route fetch through XMLHttpRequest.
// eslint-disable-next-line @typescript-eslint/no-require-imports
export const { fetch: xhrFetch } = require("whatwg-fetch") as {
  fetch: typeof fetch;
};
