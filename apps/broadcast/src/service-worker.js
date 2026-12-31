// Keeps the page itself on the OBS computer. Data is saved separately
// (output.ts). vite.config.ts fills in the version and the file list.
const CACHE = "overlay-" + __VERSION__;
const FILES = __FILES__;
const PAGE = "/";
// Only this build's files. A server that answers "Vary: Origin" would
// otherwise hide a saved module script.
const SAVED = { cacheName: CACHE, ignoreVary: true };

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        cache.addAll(
          [PAGE, ...FILES].map(
            (file) => new Request(file, { cache: "reload" }),
          ),
        ),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

// The saved page first, because it and its files are from one build. A newer
// page could name a script that never arrives. The browser checks for a new
// build on every load and saves it whole, so it shows on the next refresh.
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  // Only overlays. The example page and the script have their own addresses.
  const file =
    request.mode === "navigate"
      ? url.pathname.startsWith("/o/") && PAGE
      : FILES.includes(url.pathname) && url.pathname;
  if (file)
    event.respondWith(
      caches.match(file, SAVED).then((saved) => saved ?? fetch(request)),
    );
});
