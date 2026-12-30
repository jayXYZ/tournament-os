// Keeps the page itself on the OBS computer. Data is saved separately
// (output.ts). vite.config.ts fills in the version and the file list.
const CACHE = "overlay-" + __VERSION__;
const FILES = __FILES__;
const PAGE = "/";
const NETWORK_WAIT_MS = 3000;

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

// The newest page when the network answers in time, else the saved one.
async function page(request) {
  try {
    const response = await fetch(request, {
      signal: AbortSignal.timeout(NETWORK_WAIT_MS),
    });
    if (response.ok) return response;
  } catch {
    // Offline or too slow.
  }
  return (await caches.match(PAGE)) ?? Response.error();
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate") event.respondWith(page(request));
  // File names carry their content's hash. A server that answers "Vary: Origin"
  // would otherwise hide the saved copy from a module script.
  else if (FILES.includes(url.pathname))
    event.respondWith(
      caches
        .match(url.pathname, { ignoreVary: true })
        .then((saved) => saved ?? fetch(request)),
    );
});
