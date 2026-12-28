import { cachedAsset, putAsset, nativeAssetSizes } from "../slides/assets";
import { nativeFiles } from "../platform/files";
const day = 86400000;
export type Preview = { key: string; url: string; mime?: string };
const pending = new Map<string, Promise<Blob | undefined>>();
const waiting: (() => void)[] = [];
let running = 0;
async function limited<T>(work: () => Promise<T>) {
  if (running >= 3) await new Promise<void>((resolve) => waiting.push(resolve));
  else running++;
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}
export async function previewBlob(
  { key: id, url, mime = "image/jpeg" }: Preview,
  offline: boolean,
  signal?: AbortSignal,
) {
  if (offline) return cachedAsset(id, day);
  const existing = pending.get(id);
  if (existing) return existing;
  const job = limited(async () => {
    signal?.throwIfAborted();
    const saved = await cachedAsset(id, day).catch(() => undefined);
    if (saved) return saved;
    signal?.throwIfAborted();
    const response = await fetch(url, {
      priority: "low",
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
        : AbortSignal.timeout(15000),
    });
    if (
      !response.ok ||
      response.headers.get("content-type")?.split(";")[0] !== mime
    )
      return;
    const blob = await response.blob();
    if (!blob.size) return;
    signal?.throwIfAborted();
    await putAsset(id, blob).catch(() => {});
    return blob;
  });
  pending.set(id, job);
  try {
    return await job;
  } finally {
    pending.delete(id);
  }
}

export async function warmPreviews(previews: Preview[], signal: AbortSignal) {
  const unique = new Map(previews.map((p) => [p.key, p]));
  if (!unique.size || signal.aborted) return;
  // A native cache hit would otherwise transfer the entire file over the bridge.
  if (nativeFiles) {
    const recent = new Set(
      (await nativeAssetSizes())
        .filter((item) => Date.now() - item.accessed < day)
        .map((item) => item.url),
    );
    for (const id of unique.keys()) if (recent.has(id)) unique.delete(id);
  }
  const jobs = unique.values();
  async function worker() {
    for (const preview of jobs) {
      if (signal.aborted) return;
      await previewBlob(preview, false, signal).catch(() => {});
    }
  }
  await Promise.all([worker(), worker()]);
}
