// Public, immutable projection assets and content-hashed presentation fonts.
const presentationFonts = __EPSILON_SLIDE_FONTS__;
const presentationFontPaths = new Set(presentationFonts);
function isPresentationFont(url) {
  return (
    url.origin === self.location.origin &&
    !url.search &&
    presentationFontPaths.has(url.pathname)
  );
}
const slideMediaCache = "epsilon-slide-media-v1";
const slideMediaMetadata = "epsilon-slide-media-access-v1";
const slideMediaWeek = 7 * 24 * 60 * 60 * 1000;
const slideMediaBudget = 256 * 1024 * 1024;
const slideMediaMaxFile = 100 * 1024 * 1024;
const slideMediaChunk = 128 * 1024;
const slideMediaQueues = new Map();
let slideMediaWork;
let slideControlUntil = 0;

function isSlideMedia(url) {
  return (
    url.origin === self.location.origin &&
    !url.search &&
    /^\/api\/media\/assets\/[0-9a-f-]{36}\/content$/i.test(url.pathname)
  );
}

function yieldToSlideControl() {
  slideControlUntil = Date.now() + 1400;
}

async function paceSlideMedia(signal) {
  // Yield between short range requests so long media transfers do not monopolize upload.
  await new Promise((resolve) => setTimeout(resolve, 600));
  while (!signal.aborted && Date.now() < slideControlUntil)
    await new Promise((resolve) =>
      setTimeout(resolve, slideControlUntil - Date.now()),
    );
  if (signal.aborted) throw signal.reason;
}

async function trimSlideMedia(cache, metadata, reserve = 0) {
  const entries = [];
  let size = 0;
  for (const request of await cache.keys()) {
    const entry = await (await metadata.match(request))?.json();
    if (!entry || Date.now() - entry.touched >= slideMediaWeek) {
      await cache.delete(request);
      await metadata.delete(request);
    } else {
      entries.push({ request, ...entry });
      size += entry.size;
    }
  }
  entries.sort((a, b) => a.touched - b.touched);
  for (const entry of entries) {
    if (size + reserve <= slideMediaBudget) break;
    await cache.delete(entry.request);
    await metadata.delete(entry.request);
    size -= entry.size;
  }
}

async function downloadSlideMedia(url, cache, metadata, signal) {
  await paceSlideMedia(signal);
  if (isPresentationFont(new URL(url))) {
    const response = await fetch(url, {
      credentials: "omit",
      priority: "low",
      signal,
    });
    if (
      !response.ok ||
      response.redirected ||
      !/^(font\/|application\/font)/i.test(
        response.headers.get("Content-Type") ?? "",
      )
    ) {
      await response.body?.cancel();
      return;
    }
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength > 1024 * 1024) return;
    await trimSlideMedia(cache, metadata, bytes.byteLength);
    const headers = new Headers(response.headers);
    headers.delete("Content-Encoding");
    headers.set("Content-Length", String(bytes.byteLength));
    await cache.put(url, new Response(bytes, { headers }));
    await metadata.put(
      url,
      Response.json({ size: bytes.byteLength, touched: Date.now() }),
    );
    return;
  }
  async function chunk(start, total) {
    const response = await fetch(url, {
      credentials: "omit",
      priority: "low",
      signal,
      headers: { Range: `bytes=${start}-${start + slideMediaChunk - 1}` },
    });
    const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(
      response.headers.get("Content-Range") ?? "",
    );
    const size = Number(match?.[3]);
    const expected = Math.min(slideMediaChunk, size - start);
    if (
      response.status !== 206 ||
      !match ||
      Number(match[1]) !== start ||
      Number(match[2]) !== start + expected - 1 ||
      !Number.isSafeInteger(size) ||
      size <= start ||
      size > slideMediaMaxFile ||
      (total !== undefined && size !== total) ||
      !/^(image|video)\//i.test(response.headers.get("Content-Type") ?? "") ||
      !response.headers.get("Cache-Control")?.includes("immutable")
    ) {
      await response.body?.cancel();
      throw new Error("Unsupported presentation media response");
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length !== expected)
      throw new Error("Incomplete presentation media range");
    return { bytes, size, headers: response.headers };
  }
  const first = await chunk(0);
  await trimSlideMedia(cache, metadata, first.size);
  const headers = new Headers(first.headers);
  headers.delete("Content-Range");
  headers.delete("Content-Encoding");
  headers.set("Content-Length", String(first.size));
  let offset = first.bytes.length;
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(first.bytes);
      if (offset === first.size) controller.close();
    },
    async pull(controller) {
      await paceSlideMedia(signal);
      const { bytes } = await chunk(offset, first.size);
      offset += bytes.length;
      controller.enqueue(bytes);
      if (offset === first.size) controller.close();
    },
  });
  await cache.put(url, new Response(body, { headers }));
  await metadata.put(
    url,
    Response.json({ size: first.size, touched: Date.now() }),
  );
}

async function warmSlideMedia() {
  const cache = await caches.open(slideMediaCache);
  const metadata = await caches.open(slideMediaMetadata);
  await trimSlideMedia(cache, metadata);
  const attempted = new Set();
  for (;;) {
    const clients = new Set(
      (await self.clients.matchAll({ type: "window" })).map(
        (client) => client.id,
      ),
    );
    for (const id of slideMediaQueues.keys())
      if (!clients.has(id)) slideMediaQueues.delete(id);
    const url = [...slideMediaQueues.values()]
      .flat()
      .find((value) => !attempted.has(value));
    if (!url) return;
    attempted.add(url);
    if (await cache.match(url)) continue;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20 * 60 * 1000);
    activeSlideDownload = { url, controller };
    try {
      await downloadSlideMedia(url, cache, metadata, controller.signal);
    } catch {
      // Foreground media requests always retain their normal server fallback.
    } finally {
      clearTimeout(timeout);
      activeSlideDownload = undefined;
    }
  }
}
let activeSlideDownload;

self.addEventListener("message", (event) => {
  if (event.data?.type === "SLIDE_CONTROL_ACTIVE") {
    yieldToSlideControl();
    return;
  }
  if (
    event.data?.type !== "WARM_SLIDE_MEDIA" ||
    !event.source?.id ||
    !Array.isArray(event.data.paths)
  )
    return;
  const paths = event.data.paths.slice(0, 512).flatMap((path) => {
    if (typeof path !== "string") return [];
    try {
      const url = new URL(path, self.location.origin);
      return isSlideMedia(url) ? [url.href] : [];
    } catch {
      return [];
    }
  });
  const fonts = Array.isArray(event.data.fonts)
    ? event.data.fonts.slice(0, 18)
    : [];
  const fontUrls = presentationFonts
    .filter(
      (path) =>
        path.endsWith(".woff2") &&
        fonts.some(
          (font) =>
            typeof font === "string" &&
            /^\d{3}-(normal|italic)$/.test(font) &&
            path.startsWith("/assets/barlow-latin-" + font + "-"),
        ),
    )
    .map((path) => new URL(path, self.location.origin).href);
  paths.unshift(...fontUrls);
  if (paths.length) slideMediaQueues.set(event.source.id, paths);
  else slideMediaQueues.delete(event.source.id);
  if (
    activeSlideDownload &&
    ![...slideMediaQueues.values()].some((queue) =>
      queue.includes(activeSlideDownload.url),
    )
  )
    activeSlideDownload.controller.abort();
  slideMediaWork ??= warmSlideMedia()
    .catch(() => {})
    .finally(() => {
      slideMediaWork = undefined;
    });
  event.waitUntil(slideMediaWork);
});

async function serveSlideMedia(request) {
  const cache = await caches.open(slideMediaCache);
  const metadata = await caches.open(slideMediaMetadata);
  const url = request.url;
  const cached = await cache.match(url);
  if (!cached) return null;
  const entry = await (await metadata.match(url))?.json();
  if (!entry || Date.now() - entry.touched >= slideMediaWeek) {
    await cache.delete(url);
    await metadata.delete(url);
    return null;
  }
  await metadata
    .put(url, Response.json({ ...entry, touched: Date.now() }))
    .catch(() => {});
  const range = request.headers.get("Range");
  if (!range) return cached;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range);
  if (!match || (!match[1] && !match[2]) || request.headers.has("If-Range"))
    return null;
  const size = entry.size;
  const start = match[1]
    ? Number(match[1])
    : Math.max(0, size - Number(match[2]));
  const end =
    match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  const headers = new Headers(cached.headers);
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start > end ||
    start >= size
  ) {
    headers.set("Content-Range", `bytes */${size}`);
    headers.delete("Content-Length");
    return new Response(null, { status: 416, headers });
  }
  headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
  headers.set("Content-Length", String(end - start + 1));
  const blob = await cached.blob();
  return new Response(blob.slice(start, end + 1), { status: 206, headers });
}

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (
    event.request.method !== "GET" ||
    (!isSlideMedia(url) && !isPresentationFont(url))
  )
    return;
  event.respondWith(
    (async () => {
      const cached = await serveSlideMedia(event.request).catch(() => null);
      if (cached) return cached;
      yieldToSlideControl();
      return fetch(event.request);
    })(),
  );
});
