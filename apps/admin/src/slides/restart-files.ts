import {
  exclusive,
  fileKey,
  listFiles,
  nativeFiles,
  readFile,
  removeFile,
  sessionPrefix,
  writeFile,
} from "../platform/files";

// The successor may never have downloaded this service itself. Keep its
// temporary media separate from the user's library and offline downloads.
const bucket = "epsilon-slides-restart-";
const prefix = async (user: string, host: string) =>
  sessionPrefix + (await fileKey(JSON.stringify([user, host]))).slice(0, 24);
async function locationFor(user: string, host: string, url: string) {
  const id = await prefix(user, host);
  const digest = await fileKey(url);
  return {
    id,
    key: id + digest.slice(0, 32),
    path: "/__slides-recovery__/" + digest,
  };
}
export async function restoreAsset(user: string, host: string, url: string) {
  const { id, key, path } = await locationFor(user, host, url);
  if (nativeFiles) {
    const blob = await readFile("slides", key);
    if (!blob) return;
    const header = await blob.slice(0, 256).text();
    const end = header.indexOf("\n");
    if (end < 0) return;
    const [type, size] = JSON.parse(header.slice(0, end));
    if (blob.size !== size + end + 1) return;
    return blob.slice(end + 1, undefined, type);
  }
  return (await (await caches.open(bucket + id)).match(path))?.blob();
}
export function retainAssets(
  user: string,
  host: string,
  resources: Map<string, Blob>,
  signal: AbortSignal,
) {
  return exclusive("slides-restart-files", async () => {
    for (const [url, blob] of resources) {
      if (signal.aborted) return;
      const { id, key, path } = await locationFor(user, host, url);
      try {
        if (nativeFiles)
          await writeFile(
            "slides",
            key,
            new Blob([JSON.stringify([blob.type, blob.size]) + "\n", blob]),
          );
        else
          await (await caches.open(bucket + id)).put(path, new Response(blob));
      } catch {
        return;
      }
    }
  });
}
export function clearRestartFiles(keep?: { user: string; host: string }) {
  return exclusive("slides-restart-files", async () => {
    const id = keep ? await prefix(keep.user, keep.host) : undefined;
    if (nativeFiles) {
      for (const key of await listFiles("slides"))
        if (
          key.length === 64 &&
          key.startsWith(sessionPrefix) &&
          !(id && key.startsWith(id))
        )
          await removeFile("slides", key);
    } else if (globalThis.caches) {
      for (const name of await caches.keys())
        if (name.startsWith(bucket) && name !== bucket + id)
          await caches.delete(name);
    }
  }).catch(() => {});
}
