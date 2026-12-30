import {
  hasSoundtrack,
  releaseStagingFile,
  streamVideo,
  budgetClient,
  blobChecksum,
  cachedAssetRecord,
  prune,
  putAsset,
  useStoragePort,
} from "./assets";

let budget;
let nextLookup = 0;
let waiting;
function askPeers(url, signal, internet = false) {
  return new Promise((resolve) => {
    const lookup = String(++nextLookup);
    function done(found) {
      if (waiting?.lookup !== lookup) return;
      waiting = undefined;
      signal.removeEventListener("abort", abort);
      resolve(found);
    }
    const abort = () => done(false);
    waiting = { lookup, done };
    signal.addEventListener("abort", abort, { once: true });
    self.postMessage({ lookup, url, internet });
  });
}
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
      let serverRequest;
      function refreshTimeout() {
        clearTimeout(timeout);
        timeout = setTimeout(
          () => (serverRequest ?? controller).abort(),
          60_000,
        );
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
            // The fingerprint is stored atomically with the immutable blob.
            // Check readability here; offline maintenance still checks every byte.
            if (
              entry.fingerprint?.length === 44 &&
              entry.blob.size >= 1024 * 1024
            ) {
              const bytes = await entry.blob.slice(-1).arrayBuffer();
              if (bytes.byteLength !== 1)
                throw Error("Unreadable cached media");
            } else {
              let read = 0,
                last = 0;
              const sum = await blobChecksum(
                entry.blob,
                controller.signal,
                async (chunk) => {
                  read += chunk.byteLength;
                  const now = Date.now();
                  if (now - last >= 200 && read < entry.blob.size) {
                    refreshTimeout();
                    self.postMessage({
                      url,
                      fraction: read / entry.blob.size,
                      checking: true,
                    });
                    last = now;
                  }
                },
              );
              if (entry.checksum !== undefined && sum !== entry.checksum) {
                damaged = true;
                return;
              }
            }
          } catch {
            controller.signal.throwIfAborted();
            damaged = true;
            return;
          }
        }
        const video = entry.blob.type.startsWith("video/");
        return {
          blob: video && asset.rangePlayback ? undefined : entry.blob,
          stored: true,
          soundtrack:
            video && asset.rangePlayback
              ? await hasSoundtrack(entry.blob).catch(() => false)
              : undefined,
          video,
          version: entry.version,
        };
      }
      async function download() {
        if (cacheOnly || self.navigator?.onLine === false)
          throw new Error("Presentation asset is not cached");
        // Timing out the HTTP request must leave the peer fallback alive.
        serverRequest = new AbortController();
        const signal = AbortSignal.any([
          controller.signal,
          serverRequest.signal,
        ]);
        let blob, stored, version, video;
        const response = await fetch(url, {
          credentials: "omit",
          priority: urgent ? "high" : "low",
          signal,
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
          blob =
            video && length >= 64 * 1024 * 1024
              ? await streamVideo(stream, type, length, signal)
              : await new Response(stream, {
                  headers: { "Content-Type": type },
                }).blob();
        } else blob = await response.blob();
        signal.throwIfAborted();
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
        clearTimeout(timeout);
        stored = !!(await putAsset(url, blob, version).catch(() => false));
        if (stored && video && length >= 64 * 1024 * 1024) {
          blob = await releaseStagingFile(url, blob);
        }
        return {
          blob: stored && video && asset.rangePlayback ? undefined : blob,
          stored,
          soundtrack:
            stored && video && asset.rangePlayback
              ? await hasSoundtrack(blob).catch(() => false)
              : undefined,
          video,
          version,
        };
      }
      try {
        // Cached reads are independent of another window's download.
        let result = await readCached();
        // Peer transfers use their own block timeout and commit to the cache.
        // Do not hold the download lock while a peer is writing.
        if (!result && asset.peerFirst && !damaged) {
          clearTimeout(timeout);
          const found = await askPeers(url, controller.signal);
          controller.signal.throwIfAborted();
          refreshTimeout();
          if (found) result = await readCached();
        }
        if (!result) {
          if (asset.streamUncached && kind === "media") {
            // Let the output's native media element stream any online cache miss.
            result = {};
          } else {
            try {
              result =
                typeof navigator !== "undefined" && navigator.locks
                  ? await navigator.locks.request(
                      "epsilon-slide:" + url,
                      { signal: controller.signal },
                      async () => (await readCached()) ?? download(),
                    )
                  : await download();
            } catch (error) {
              // The server cannot serve an unsynced file. Release the lock
              // before asking an internet peer to fill the cache.
              if (!asset.peerFirst || damaged || controller.signal.aborted)
                throw error;
              clearTimeout(timeout);
              serverRequest = undefined;
              if (await askPeers(url, controller.signal, true))
                result = await readCached();
              if (!result) throw error;
            }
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
  if (data?.lookup) {
    if (waiting?.lookup === data.lookup) waiting.done(data.found);
    return;
  }
  if (data?.budget) {
    budget = budgetClient(data.budget);
    return;
  }
  if (data?.storage) return useStoragePort(data.storage);
  if (data?.recheck && Array.isArray(data.recheck)) {
    for (const url of data.recheck) delivered.delete(url);
    void pump();
    return;
  }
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
