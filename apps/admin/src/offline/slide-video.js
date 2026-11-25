// Safari expects a conventional HTTP byte-range response for video playback.
async function presentationVideo(request, url) {
  const key = url.pathname;
  const blob = await cachedAsset(key, 60_000);
  if (!blob?.type.startsWith("video/")) return;
  const headers = new Headers({
    "Content-Type": blob.type,
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
  });
  const range = request.headers.get("Range");
  if (!range) {
    headers.set("Content-Length", String(blob.size));
    return new Response(blob, { headers });
  }
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range);
  if (!match || (!match[1] && !match[2]) || request.headers.has("If-Range"))
    return;
  const start = match[1]
    ? Number(match[1])
    : Math.max(0, blob.size - Number(match[2]));
  const end =
    match[1] && match[2]
      ? Math.min(Number(match[2]), blob.size - 1)
      : blob.size - 1;
  if (!Number.isSafeInteger(start) || start > end || start >= blob.size) {
    headers.set("Content-Range", `bytes */${blob.size}`);
    return new Response(null, { status: 416, headers });
  }
  headers.set("Content-Range", `bytes ${start}-${end}/${blob.size}`);
  headers.set("Content-Length", String(end - start + 1));
  return new Response(blob.slice(start, end + 1), { status: 206, headers });
}
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (
    event.request.method !== "GET" ||
    url.origin !== self.location.origin ||
    url.search !== "?slides-cache=1" ||
    !/^\/api\/media\/assets\/[\da-f-]{36}\/content$/i.test(url.pathname)
  )
    return;
  event.respondWith(
    (async () =>
      (await presentationVideo(event.request, url).catch(() => undefined)) ??
      fetch(event.request))(),
  );
});
