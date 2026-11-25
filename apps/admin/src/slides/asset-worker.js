import { cachedAsset, prune, transaction } from "./asset-store.js";

let queue = [];
let active;
let running = false;
const delivered = new Set();
let lastPrune = 0;

async function pump() {
  if (running) return;
  running = true;
  try {
    while (queue.length) {
      const asset = queue.find(({ url }) => !delivered.has(url));
      if (!asset) break;
      const { url, kind, urgent, attempts = 0 } = asset;
      const controller = new AbortController();
      active = { url, controller };
      let timeout;
      function refreshTimeout() {
        clearTimeout(timeout);
        timeout = setTimeout(() => controller.abort(), 60_000);
      }
      refreshTimeout();
      async function load() {
        let blob = await cachedAsset(url).catch(() => undefined);
        controller.signal.throwIfAborted();
        if (!blob) {
          const response = await fetch(url, {
            credentials: "omit",
            priority: urgent ? "high" : "low",
            signal: controller.signal,
          });
          const type = response.headers.get("Content-Type") ?? "";
          if (
            !response.ok ||
            response.status !== 200 ||
            response.redirected ||
            !(kind === "font"
              ? /^(font\/|application\/(font|octet-stream))/i.test(type)
              : /^(image\/|video\/|application\/pdf(?:;|$))/i.test(type))
          ) {
            await response.body?.cancel();
            throw new Error("Invalid presentation asset");
          }
          const length = Number(response.headers.get("Content-Length"));
          let bytes = 0;
          let lastReport = 0;
          if (response.body && typeof TransformStream !== "undefined") {
            const stream = response.body.pipeThrough(
              new TransformStream({
                transform(chunk, streamController) {
                  refreshTimeout();
                  bytes += chunk.byteLength;
                  const now = Date.now();
                  if (length > 0 && now - lastReport >= 150) {
                    lastReport = now;
                    self.postMessage({
                      url,
                      fraction: Math.min(bytes / length, 0.99),
                    });
                  }
                  streamController.enqueue(chunk);
                },
              }),
            );
            blob = await new Response(stream, {
              headers: { "Content-Type": type },
            }).blob();
          } else blob = await response.blob();
          controller.signal.throwIfAborted();
          // Quota or private browsing can prevent persistence. Playback can
          // still use the downloaded resource in this window.
          await transaction((store) => {
            store.put({ url, blob, accessed: Date.now() });
          }).catch(() => {});
        }
        return blob;
      }
      try {
        // A controller and its popout may discover the same cold asset together.
        // Check IndexedDB under an origin-wide lock when the browser supports it.
        const blob =
          typeof navigator !== "undefined" && navigator.locks
            ? await navigator.locks.request(
                "epsilon-slide:" + url,
                { signal: controller.signal },
                load,
              )
            : await load();
        if (queue.some((entry) => entry.url === url)) {
          delivered.add(url);
          self.postMessage({ url, blob });
        }
      } catch {
        if (
          controller.signal.aborted &&
          controller.signal.reason === "reprioritized"
        )
          continue;
        const pending = queue.find((entry) => entry.url === url);
        if (pending && attempts === 0 && !pending.urgent) {
          pending.attempts = 1;
          queue = [...queue.filter((entry) => entry.url !== url), pending];
          continue;
        }
        delivered.add(url);
        self.postMessage({ url });
      } finally {
        clearTimeout(timeout);
        active = undefined;
      }
    }
  } finally {
    running = false;
  }
}

self.onmessage = ({ data }) => {
  if (!Array.isArray(data)) return;
  queue = data;
  const urls = new Set(queue.map(({ url }) => url));
  for (const url of delivered) if (!urls.has(url)) delivered.delete(url);
  const first = queue.find(({ url }) => !delivered.has(url));
  const activeAsset = active && queue.find(({ url }) => url === active.url);
  if (active && (!activeAsset || (first?.urgent && !activeAsset.urgent))) {
    active.controller.abort("reprioritized");
    self.postMessage({ url: active.url, fraction: 0 });
  }
  if (Date.now() - lastPrune >= 60 * 60 * 1000) {
    lastPrune = Date.now();
    void prune().catch(() => {});
  }
  void pump();
};
