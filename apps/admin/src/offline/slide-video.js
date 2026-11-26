// Safari expects a conventional HTTP byte-range response for video playback.
async function presentationVideo(request, url) {
  const key = url.pathname;
  const cached = await cachedAssetRecord(key, 60_000);
  const blob = cached?.blob;
  const version = url.searchParams.get("v");
  if (
    !blob?.size ||
    !blob.type.startsWith("video/") ||
    (version && version !== cached.version)
  )
    return;
  const headers = new Headers({
    "Content-Type": blob.type,
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
  });
  const etag = cached.version ? '"' + cached.version + '"' : undefined;
  if (etag) headers.set("ETag", etag);
  const range = request.headers.get("Range");
  const ifRange = request.headers.get("If-Range");
  const match = range && /^bytes=(\d*)-(\d*)$/i.exec(range);
  // No validator is stored for the synthetic URL. A conditional range or
  // unsupported range syntax can still use the complete local representation.
  if (
    request.method === "HEAD" ||
    (ifRange !== null && ifRange !== etag) ||
    !match ||
    (!match[1] && !match[2])
  ) {
    headers.set("Content-Length", String(blob.size));
    return new Response(request.method === "HEAD" ? null : blob, { headers });
  }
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
    !["GET", "HEAD"].includes(event.request.method) ||
    url.origin !== self.location.origin ||
    url.searchParams.get("slides-cache") !== "1" ||
    !/^\/api\/media\/assets\/[\da-f-]{36}\/content$/i.test(url.pathname)
  )
    return;
  event.respondWith(
    (async () =>
      (await presentationVideo(event.request, url).catch(() => undefined)) ??
      new Response(null, { status: 404 }))(),
  );
});
