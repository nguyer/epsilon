/* App files only: private API responses and media never enter this shared cache. */
const CACHE = __EPSILON_CACHE__;
const FILES = __EPSILON_FILES__;
const urls = new Set(
  FILES.map((path) => new URL(path, self.location.origin).href),
);
const clientFiles = new Map();
const availabilityText = __EPSILON_OFFLINE_TEXT__;
const shellFiles = FILES.filter((path) => path !== "/index.html").concat(
  "/index.html",
);
let preparation;
function matchShellFile(cache, request) {
  // These are versioned, same-origin static files, never user-specific responses.
  return cache.match(request, { ignoreVary: true });
}
async function populateShell(cache, files) {
  // Avoid starting hundreds of requests at once on a mobile connection.
  for (let start = 0; start < files.length; start += 12) {
    await cache.addAll(
      files
        .slice(start, start + 12)
        .map((path) => new Request(path, { cache: "reload" })),
    );
  }
}
async function missingShellFiles(cache) {
  const present = await Promise.all(
    shellFiles.map((path) => matchShellFile(cache, path)),
  );
  return shellFiles.filter((_, index) => !present[index]);
}
function repairShell() {
  if (self.navigator?.onLine === false) return Promise.resolve();
  preparation ??= (async () => {
    const cache = await caches.open(CACHE);
    const missing = await missingShellFiles(cache);
    await populateShell(cache, missing);
  })()
    .catch(() => {
      // The existing files are still usable; retry at the next online launch.
    })
    .finally(() => {
      preparation = undefined;
    });
  return preparation;
}
async function previouslyCached(request) {
  for (const name of (await caches.keys()).reverse()) {
    if (name === CACHE || !name.startsWith("epsilon-shell-")) continue;
    const match = await matchShellFile(await caches.open(name), request);
    if (match) return match;
  }
}
function offlinePage() {
  const locale = self.navigator?.language?.startsWith("es") ? "es" : "en";
  return new Response(
    '<!doctype html><html lang="' +
      locale +
      '"><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Epsilon</title><body><main><h1>Epsilon</h1><p>' +
      availabilityText[locale] +
      "</p></main></body></html>",
    {
      status: 503,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      },
    },
  );
}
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
        await populateShell(cache, shellFiles);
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
  if (event.data?.type === "PREPARE_OFFLINE_SHELL") {
    event.waitUntil(repairShell());
    return;
  }
  if (event.data?.type !== "VERIFY_OFFLINE_SHELL" || !event.ports[0]) return;
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await repairShell();
      const complete = (await missingShellFiles(cache)).length === 0;
      event.ports[0].postMessage({ ready: complete, version: CACHE });
    })(),
  );
});
async function freshHome(request) {
  const controller = new AbortController();
  let timer;
  try {
    return await Promise.race([
      fetch(request, {
        cache: "no-cache",
        redirect: "error",
        signal: controller.signal,
      }).then(async (response) => {
        if (
          !response.ok ||
          response.redirected ||
          !/^text\/html(?:;|$)/i.test(
            response.headers.get("Content-Type") ?? "",
          )
        )
          return undefined;
        // Keep the timeout in effect until the HTML itself has arrived.
        const html = await response.clone().text();
        return html.includes('id="root"') &&
          /name="application-name" content="[Eε]psilon"/.test(html)
          ? response
          : undefined;
      }),
      new Promise((resolve) => {
        timer = setTimeout(() => {
          resolve(undefined);
          controller.abort();
        }, 1500);
      }),
    ]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
self.addEventListener("fetch", (event) => {
  const request = event.request,
    url = new URL(request.url);
  if (
    request.method !== "GET" ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/")
  )
    return;
  const home = url.pathname === "/" || url.pathname === "/index.html";
  const navigation =
    (request.mode === "navigate" || request.destination === "document") &&
    (home ||
      /^\/(?:charts|slides|plans|songs|people|media|music-stand)(?:\/|$)/.test(
        url.pathname,
      ));
  const appAsset = url.pathname.startsWith("/assets/");
  if (!navigation && !urls.has(url.href) && !appAsset) return;
  event.respondWith(
    (async () => {
      const cacheKey = navigation ? "/index.html" : request;
      let cached;
      try {
        const cache = await caches.open(CACHE);
        cached = await matchShellFile(cache, cacheKey);
        if (!cached && (appAsset || navigation))
          cached = await previouslyCached(cacheKey);
      } catch {
        // Storage can be temporarily unavailable when a Home Screen app wakes up.
      }
      if (navigation) {
        // The installed worker owns a complete versioned shell. Registration
        // checks for a newer build in the background after startup.
        if (cached) return cached;
        if (self.navigator?.onLine !== false) {
          const latest = await freshHome(request);
          if (latest) return latest;
        }
        return offlinePage();
      }
      return cached ?? fetch(request);
    })(),
  );
});

self.addEventListener("push", (event) => {
  let message;
  try {
    message = event.data?.json();
  } catch {
    return;
  }
  if (typeof message?.title !== "string" || typeof message.body !== "string")
    return;
  event.waitUntil(
    self.registration.showNotification(message.title, {
      body: message.body,
      tag: `service-assignment:${message.serviceId}`,
      icon: "/icons/icon-192.png",
      data: { assignmentId: message.assignmentId },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const assignmentId = event.notification.data?.assignmentId;
  const target = new URL("/", self.location.origin);
  if (typeof assignmentId === "string" && /^[\da-f-]{36}$/i.test(assignmentId))
    target.searchParams.set("assignment", assignmentId);
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      const openAssignment = windows.find(
        (client) => client.url === target.href,
      );
      return openAssignment
        ? openAssignment.focus()
        : self.clients.openWindow(target.href);
    })(),
  );
});
