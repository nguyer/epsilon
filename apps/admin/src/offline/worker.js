/* App files only: private API responses and media never enter this shared cache. */
const CACHE = __EPSILON_CACHE__;
const FILES = __EPSILON_FILES__;
const urls = new Set(
  FILES.map((path) => new URL(path, self.location.origin).href),
);
self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(CACHE);
        await cache.addAll(
          FILES.map((path) => new Request(path, { cache: "reload" })),
        );
      } catch (error) {
        await caches.delete(CACHE);
        throw error;
      }
    })(),
  );
});
// No skipWaiting: an update must never replace an app currently in use.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys())
        if (name.startsWith("epsilon-shell-") && name !== CACHE)
          await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});
self.addEventListener("message", (event) => {
  if (event.data?.type !== "VERIFY_OFFLINE_SHELL" || !event.ports[0]) return;
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      const complete = (
        await Promise.all(FILES.map((path) => cache.match(path)))
      ).every(Boolean);
      event.ports[0].postMessage({ ready: complete, version: CACHE });
    })(),
  );
});
self.addEventListener("fetch", (event) => {
  const request = event.request,
    url = new URL(request.url);
  if (
    request.method !== "GET" ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/")
  )
    return;
  const navigation =
    request.mode === "navigate" &&
    (url.pathname === "/" || /^\/charts(?:\/|$)/.test(url.pathname));
  if (!navigation && !urls.has(url.href)) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      return (
        (await cache.match(navigation ? "/index.html" : request)) ??
        fetch(request)
      );
    })(),
  );
});
