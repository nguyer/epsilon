import {
  diskKey,
  openVideo,
  removeVideo,
  videoWriter,
  largeVideo,
} from "./video-files";
import { platform, type StorageBridge, type StorageCommand } from "./index";

export let nativeFiles: StorageBridge | undefined = platform.storage;

// Dedicated workers have no WebView bridge. Transfer a private port before the
// first job, keeping the platform endpoint in the trusted main frame.
export function attachStorage(worker: Worker) {
  const storage = nativeFiles;
  if (!storage) return;
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = async ({
    data,
  }: {
    data: { id: number; command: StorageCommand };
  }) => {
    try {
      port1.postMessage({
        id: data.id,
        value: await storage.postMessage(data.command),
      });
    } catch {
      port1.postMessage({ id: data.id, error: true });
    }
  };
  worker.postMessage({ storage: port2 }, [port2]);
  const stop = worker.terminate.bind(worker);
  worker.terminate = () => {
    port1.close();
    stop();
  };
}
export function useStoragePort(port: MessagePort) {
  let id = 0;
  const callbacks = new Map<
    number,
    (data: { error?: boolean; value?: unknown }) => void
  >();
  port.onmessage = ({ data }) => callbacks.get(data.id)?.(data);
  nativeFiles = {
    postMessage(command) {
      return new Promise((resolve, reject) => {
        const request = ++id;
        callbacks.set(request, (data) => {
          callbacks.delete(request);
          if (data.error) reject(new Error("Native storage failed"));
          else resolve(data.value);
        });
        port.postMessage({ id: request, command });
      });
    },
  };
}

type Area = "audio" | "assets" | "services" | "practice" | "slides" | "prefs";
const chunk = 384 * 1024;
const pending = new Map<string, Promise<unknown>>();
export async function exclusive<T>(
  name: string,
  work: () => Promise<T>,
): Promise<T> {
  if (globalThis.navigator?.locks)
    return await navigator.locks.request("epsilon.native." + name, work);
  const next = (pending.get(name) ?? Promise.resolve()).then(work, work);
  pending.set(name, next);
  const done = () => {
    if (pending.get(name) === next) pending.delete(name);
  };
  void next.then(done, done);
  return next;
}
export async function fileKey(key: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(key),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
async function base64(blob: Blob) {
  if (typeof FileReader === "undefined")
    return btoa(
      Array.from(new Uint8Array(await blob.arrayBuffer()), (x) =>
        String.fromCharCode(x),
      ).join(""),
    );
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
export async function writeFile(store: Area, key: string, blob: Blob) {
  for (let offset = 0; offset < blob.size || offset === 0; offset += chunk) {
    const data = await base64(blob.slice(offset, offset + chunk));
    await nativeFiles!.postMessage({
      action: "write",
      store,
      key,
      offset,
      data,
      last: offset + chunk >= blob.size,
    });
  }
}
export async function readFile(store: Area, key: string, type = "") {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let writer: Awaited<ReturnType<typeof videoWriter>> | undefined;
  try {
    let offset = 0;
    while (true) {
      const part = (await nativeFiles!.postMessage({
        action: "read",
        store,
        key,
        offset,
      })) as { size: number; data: string } | null;
      if (!part && !offset) return;
      if (!part || (!part.data && offset < part.size))
        throw new Error("Incomplete local file");
      const raw = atob(part.data);
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      if (
        !offset &&
        largeVideo(part.size, type) &&
        typeof globalThis.navigator?.storage?.getDirectory === "function"
      )
        writer = await videoWriter(type);
      if (writer) await writer.stream.write(bytes);
      else parts.push(bytes);
      offset += bytes.length;
      if (offset === part.size)
        return writer
          ? await writer.finish(part.size)
          : new Blob(parts, { type });
    }
  } catch (e) {
    await writer?.discard();
    throw e;
  }
}
export function removeFile(store: Area, key: string) {
  if (store === "assets" && diskKey(key)) return removeVideo(key);
  return nativeFiles!.postMessage({ action: "remove", store, key });
}
export function listFiles(store: Area) {
  return nativeFiles!.postMessage({ action: "list", store }) as Promise<
    string[]
  >;
}
export function writeJSON(store: Area, key: string, value: unknown) {
  return writeFile(store, key, new Blob([JSON.stringify(value)]));
}
export async function readJSON<T>(
  store: Area,
  key: string,
): Promise<T | undefined> {
  const file = await readFile(store, key);
  if (file) return JSON.parse(await file.text());
}
export async function nativeUsage() {
  const areas: Area[] = [
    "audio",
    "assets",
    "services",
    "practice",
    "slides",
    "prefs",
  ];
  const sizes = await Promise.all(
    areas.map(
      (store) =>
        nativeFiles!.postMessage({ action: "usage", store }) as Promise<number>,
    ),
  );
  return sizes.reduce((a, b) => a + b, 0);
}

export type Attachment = { file: string; type: string; size: number };
export async function readAttachment(store: Area, ref: Attachment) {
  const blob =
    store === "assets" && diskKey(ref.file)
      ? await openVideo(ref.file, ref.type)
      : await readFile(store, ref.file, ref.type);
  if (!blob || blob.size !== ref.size) throw new Error("Incomplete attachment");
  return blob;
}
// Each collection publishes its JSON index after the new binaries are complete.
// Only then can the old binaries be unlinked. Interrupted writes are collected
// on the first access after restart.
// Plans share the native services directory. Attachment keys have 32 digits.
export const sessionPrefix = "73657373";
export const photoIndex = "70686f746f73".padEnd(64, "0");
export const catalogIndex = "636174616c6f67".padEnd(64, "0");
export const songsIndex = "736f6e6773".padEnd(64, "0");
export const planIndex = "706c616e73".padEnd(64, "0");
const checked = new Set<Area>();
export function collection<
  T extends { attachments?: Record<string, Attachment> },
>(store: Area, index = "index") {
  return async function run<R>(
    work: (
      rows: Map<string, T>,
      attach: (blob: Blob) => Promise<Attachment>,
    ) => Promise<R> | R,
  ) {
    return exclusive(store + index, async () => {
      const rows = new Map(await readJSON<[string, T][]>(store, index));
      const refs = () =>
        new Set(
          [...rows.values()].flatMap((row) =>
            Object.values(row.attachments ?? {}).map((a) => a.file),
          ),
        );
      const previous = refs();
      if (index === "index" && !checked.has(store)) {
        for (const key of await listFiles(store))
          if (
            key !== "index" &&
            !(
              store === "slides" &&
              key.length === 64 &&
              key.startsWith(sessionPrefix)
            ) &&
            !(
              store === "services" &&
              (key === planIndex ||
                key === songsIndex ||
                key === catalogIndex ||
                key === photoIndex ||
                (key.length === 64 && key.startsWith("75706c64")))
            ) &&
            !previous.has(key)
          )
            await removeFile(store, key);
        checked.add(store);
      }
      const before = JSON.stringify([...rows]);
      const created: string[] = [];
      let committed = false;
      try {
        const result = await work(rows, async (blob) => {
          const file = crypto.randomUUID().replaceAll("-", "");
          await writeFile(store, file, blob);
          created.push(file);
          return { file, type: blob.type, size: blob.size };
        });
        const after = JSON.stringify([...rows]);
        if (before !== after) {
          if (index !== "index" && !rows.size) await removeFile(store, index);
          else await writeFile(store, index, new Blob([after]));
        }
        committed = true;
        return result;
      } finally {
        const retained = committed ? refs() : previous;
        for (const key of [...created, ...previous])
          if (!retained.has(key))
            await removeFile(store, key).catch(() => checked.delete(store));
      }
    });
  };
}
