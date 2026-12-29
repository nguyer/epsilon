import {
  budgetClient,
  blobChecksum,
  cachedAssetRecord,
  prune,
  putAsset,
  useStoragePort,
} from "./assets";

let budget;
let queue = [];
let active;
let running = false;
const delivered = new Set();
const missing = new Set();
let cacheOnly = false;
let verifying = false;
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
      let damaged = false;
      async function readCached() {
        const entry = await cachedAssetRecord(url, 60_000).catch(
          () => undefined,
        );
        controller.signal.throwIfAborted();
        if (!entry?.blob.size) return;
        if (asset.verify && !entry.pending) {
          try {
            const sum = await blobChecksum(entry.blob, controller.signal);
            if (entry.checksum !== undefined && sum !== entry.checksum) {
              damaged = true;
              return;
            }
          } catch {
            return;
          }
        }
        const video = entry.blob.type.startsWith("video/");
        return {
          blob: video && asset.rangePlayback ? undefined : entry.blob,
          stored: true,
          video,
          version: entry.version,
        };
      }
      async function download() {
        if (cacheOnly || self.navigator?.onLine === false)
          throw new Error("Presentation asset is not cached");
        let blob, stored, version, video;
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
        video = type.startsWith("video/");
        const length = Number(response.headers.get("Content-Length"));
        if (length > 0 && budget && !(await budget(length))) {
          await response.body?.cancel();
          return { space: true };
        }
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
        if (
          !blob.size ||
          (length &&
            !response.headers.has("Content-Encoding") &&
            blob.size !== length)
        )
          throw new Error("Incomplete presentation asset");
        if (video)
          version =
            Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
        // Quota or private browsing can prevent persistence. Playback can
        // still use the downloaded resource in this window.
        if (!length && budget && !(await budget(blob.size)))
          return { space: true };
        stored = !!(await putAsset(url, blob, version).catch(() => false));
        return {
          blob: stored && video && asset.rangePlayback ? undefined : blob,
          stored,
          video,
          version,
        };
      }
      try {
        // Cached reads are independent of another window's download.
        let result = await readCached();
        if (!result) {
          if (asset.streamUncached && kind === "media") {
            // Let the output's native media element stream any online cache miss.
            result = {};
          } else {
            result =
              typeof navigator !== "undefined" && navigator.locks
                ? await navigator.locks.request(
                    "epsilon-slide:" + url,
                    { signal: controller.signal },
                    async () => (await readCached()) ?? download(),
                  )
                : await download();
          }
        }
        if (verifying && !asset.verify) continue;
        if (queue.some((entry) => entry.url === url)) {
          delivered.add(url);
          missing.delete(url);
          self.postMessage({
            url,
            ...result,
            ...(asset.verify && { checked: true, damaged }),
          });
        }
      } catch {
        if (
          controller.signal.aborted &&
          controller.signal.reason === "reprioritized"
        )
          continue;
        const pending = queue.find((entry) => entry.url === url);
        if (
          pending &&
          attempts === 0 &&
          !pending.urgent &&
          !cacheOnly &&
          self.navigator?.onLine !== false
        ) {
          pending.attempts = 1;
          queue = [...queue.filter((entry) => entry.url !== url), pending];
          continue;
        }
        if (verifying && !asset.verify) continue;
        delivered.add(url);
        missing.add(url);
        self.postMessage({
          url,
          ...(asset.verify && { checked: true, damaged }),
        });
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
  if (data?.budget) {
    budget = budgetClient(data.budget);
    return;
  }
  if (data?.storage) return useStoragePort(data.storage);
  if (!Array.isArray(data)) return;
  const wasOffline = cacheOnly;
  cacheOnly = data.some((asset) => asset.cacheOnly);
  if (wasOffline && !cacheOnly)
    for (const url of missing) delivered.delete(url);
  const verify = data.some((asset) => asset.verify);
  if (verify && !verifying) delivered.clear();
  verifying = verify;
  queue = data;
  const urls = new Set(queue.map(({ url }) => url));
  for (const url of delivered)
    if (!urls.has(url)) {
      delivered.delete(url);
      missing.delete(url);
    }
  const first = queue.find(({ url }) => !delivered.has(url));
  const activeAsset = active && queue.find(({ url }) => url === active.url);
  if (
    active &&
    (!activeAsset ||
      (first?.urgent && !activeAsset.urgent) ||
      (!wasOffline && cacheOnly))
  ) {
    active.controller.abort("reprioritized");
    self.postMessage({ url: active.url, fraction: 0 });
  }
  if (Date.now() - lastPrune >= 60 * 60 * 1000) {
    lastPrune = Date.now();
    void prune().catch(() => {});
  }
  void pump();
};
