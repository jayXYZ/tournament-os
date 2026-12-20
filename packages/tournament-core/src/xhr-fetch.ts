// React Native uses this polyfill to route fetch through XMLHttpRequest.
export const { fetch: xhrFetch } = require("whatwg-fetch") as {
  fetch: typeof fetch;
};
