// The File snapshot stays disk-backed. In particular, don't turn it into an
// ArrayBuffer or assemble a multi-GB Blob out of in-memory network chunks.
export const largeVideo = (size: number, type: string) =>
  size >= 64 * 1024 * 1024 && type.startsWith("video/");
const folder = async () =>
  (await navigator.storage.getDirectory()).getDirectoryHandle("epsilon-video", {
    create: true,
  });
export const diskKey = (key: string) => /^video-[a-f0-9]{32}$/.test(key);
// Reclaim interrupted transfers on a later launch. Keep recently written
// files while another window may still be publishing its asset index.
export async function sweepVideos(keep: Set<string>) {
  if (typeof globalThis.navigator?.storage?.getDirectory !== "function") return;
  const root = await folder();
  const entries = root as FileSystemDirectoryHandle & {
    keys(): AsyncIterable<string>;
  };
  for await (const key of entries.keys()) {
    if (!diskKey(key) || keep.has(key)) continue;
    const file = await root
      .getFileHandle(key)
      .then((h) => h.getFile())
      .catch(() => undefined);
    if (file && Date.now() - file.lastModified > 86400000)
      await removeVideo(key);
  }
}
const keys = new WeakMap<Blob, string>();
export const videoKey = (blob: Blob) => keys.get(blob);
// Call only after the durable asset index has committed this disk key.
export function adoptVideoFile(blob: Blob) {
  keys.delete(blob);
}
export async function removeVideo(key: string) {
  if (diskKey(key))
    await (await folder()).removeEntry(key).catch((error) => {
      if (error.name !== "NotFoundError") throw error;
    });
}
export function releaseVideoFile(blob: Blob) {
  const key = keys.get(blob);
  if (key) void removeVideo(key).catch(() => {});
}
export async function openVideo(key: string, type: string) {
  if (!diskKey(key)) throw Error("Invalid video file");
  const file = await (await (await folder()).getFileHandle(key)).getFile();
  return file.slice(0, file.size, type);
}
export async function videoWriter(type: string) {
  const key = "video-" + crypto.randomUUID().replaceAll("-", "");
  const handle = await (await folder()).getFileHandle(key, { create: true });
  const stream = await handle.createWritable().catch(async (e) => {
    await removeVideo(key);
    throw e;
  });
  return {
    stream,
    async finish(size: number) {
      await stream.close();
      const blob = await openVideo(key, type);
      if (blob.size !== size) throw Error("Incomplete video");
      keys.set(blob, key);
      return blob;
    },
    async discard() {
      await stream.abort().catch(() => {});
      await removeVideo(key).catch(() => {});
    },
  };
}
export async function streamVideo(
  input: ReadableStream<Uint8Array<ArrayBuffer>>,
  type: string,
  size: number,
  signal: AbortSignal,
) {
  const output = await videoWriter(type);
  try {
    await input.pipeTo(output.stream, { signal, preventClose: true });
    return await output.finish(size);
  } catch (e) {
    await output.discard();
    throw e;
  }
}
