/* App files only: private API responses and media never enter this shared cache. */
const CACHE = __EPSILON_CACHE__;
const FILES = __EPSILON_FILES__;
const urls = new Set(
  FILES.map((path) => new URL(path, self.location.origin).href),
);
const clientFiles = new Map();
async function pruneUnusedShells() {
  const clients = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });
  const live = new Set(clients.map((client) => client.id));
  for (const id of clientFiles.keys())
    if (!live.has(id)) clientFiles.delete(id);
  // Older app versions do not report their files. Keep their complete shells
  // until those windows close; never guess which assets an active page needs.
  if (clients.some((client) => !clientFiles.has(client.id))) return;
  for (const name of await caches.keys()) {
    if (!name.startsWith("epsilon-shell-") || name === CACHE) continue;
    const cache = await caches.open(name);
    let used = false;
    for (const files of clientFiles.values()) {
      if (
        (await Promise.all(files.map((file) => cache.match(file)))).every(
          Boolean,
        )
      ) {
        used = true;
        break;
      }
    }
    if (!used) await caches.delete(name);
  }
}
self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(CACHE);
        await cache.addAll(
          FILES.map((path) => new Request(path, { cache: "reload" })),
        );
        // Activate only after the entire new shell is available. Open pages keep
        // running their existing code and can still fetch their older assets.
        await self.skipWaiting();
      } catch (error) {
        await caches.delete(CACHE);
        throw error;
      }
    })(),
  );
});
// Activation changes the fetch handler, never reloads an open presentation/player.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      await self.clients.claim();
      await Promise.all([
        pruneUnusedShells(),
        caches.delete("epsilon-slide-media-v1"),
        caches.delete("epsilon-slide-media-access-v1"),
      ]);
    })(),
  );
});
self.addEventListener("message", (event) => {
  if (
    event.data?.type === "CLIENT_SHELL_FILES" &&
    typeof event.source?.id === "string"
  ) {
    const files = event.data.files;
    if (
      !Array.isArray(files) ||
      !files.length ||
      files.length > 32 ||
      !files.every(
        (file) =>
          typeof file === "string" &&
          file.startsWith("/assets/") &&
          !file.includes(".."),
      )
    )
      return;
    clientFiles.set(event.source.id, files);
    event.waitUntil(pruneUnusedShells());
    return;
  }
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
  const appAsset = url.pathname.startsWith("/assets/");
  if (!navigation && !urls.has(url.href) && !appAsset) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      // The dashboard must pick up new builds while open Charts instances keep
      // their versioned offline shell. Never cache a partial new build here.
      if (navigation && url.pathname === "/") {
        try {
          const response = await fetch(request, {
            cache: "no-cache",
            signal: AbortSignal.timeout(3000),
          });
          if (response.ok) return response;
        } catch {}
      }
      const cached = await cache.match(navigation ? "/index.html" : request);
      if (cached) return cached;
      if (appAsset) {
        // An open page can request a lazy chunk or font from its previous build.
        for (const name of await caches.keys()) {
          if (!name.startsWith("epsilon-shell-") || name === CACHE) continue;
          const previous = await (await caches.open(name)).match(request);
          if (previous) return previous;
        }
      }
      return fetch(request);
    })(),
  );
});
