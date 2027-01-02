import {
  inferStemPart,
  type Resource,
  type Song,
  type MusicalKey,
} from "@church/music-model";
import { createBrowserId } from "../browser-id";
import { api, ApiError, uploadForm } from "../api";
import { t as tr } from "../i18n";
import { accountStore } from "./account-store";
import {
  exclusive,
  nativeFiles,
  readFile,
  writeFile,
  removeFile,
} from "../platform/files";
import { retryable } from "./sync-state";
import { pendingSongs, loadSong, songEvents } from "./songs";

export type Transfer = {
  id: string;
  songId: string;
  title: string;
  arrangement: string;
  kind: Resource["kind"] | "art";
  key: MusicalKey;
  name: string;
  mime: string;
  bytes: number;
  offset: number;
  error?: string;
};
const chunk = 4 * 1024 * 1024;
const prefix = "75706c64";
const store = accountStore<{
  items: Transfer[];
  scratch?: Record<string, number>;
  attachments?: never;
}>("epsilon-transfers", prefix.padEnd(64, "0"), () => ({ items: [] }));
export const transferEvents = new EventTarget();
let db: Promise<IDBDatabase> | undefined;
async function piece(
  id: string,
  n: number,
  action: "get" | "put" | "delete",
  data?: Blob,
) {
  if (!/^[a-f0-9-]{36}$/.test(id) || !Number.isSafeInteger(n) || n < 0)
    throw new Error(tr("Upload failed."));
  const key =
    prefix + id.replaceAll("-", "") + n.toString(16).padStart(24, "0");
  if (nativeFiles) {
    if (action === "get") return readFile("services", key);
    if (action === "put") await writeFile("services", key, data!);
    else await removeFile("services", key);
    return;
  }
  db ??= new Promise((resolve, reject) => {
    const req = indexedDB.open("epsilon-transfer-data", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("chunks");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const database = await db;
  return new Promise<Blob | undefined>((resolve, reject) => {
    const tx = database.transaction(
      "chunks",
      action === "get" ? "readonly" : "readwrite",
    );
    const s = tx.objectStore("chunks");
    const req =
      action === "put"
        ? s.put(data, key)
        : action === "delete"
          ? s.delete(key)
          : s.get(key);
    tx.oncomplete = () => resolve(action === "get" ? req.result : undefined);
    tx.onabort = () => reject(tx.error);
  });
}
export const transfers = (user: string) => store(user, (a) => a.items);
function changed() {
  transferEvents.dispatchEvent(new Event("change"));
}
// Publish a transfer only after copying every chunk. Retain a cleanup
// record during both staging and removal in case the app is terminated.
async function erase(user: string, id: string) {
  const bytes = await store(user, (a) => a.scratch?.[id] ?? 0);
  if (!bytes) return;
  for (let i = 0; i < bytes; i += chunk) await piece(id, i / chunk, "delete");
  await store(
    user,
    (a) => {
      if (a.scratch) delete a.scratch[id];
    },
    true,
  );
}
export async function recoverTransfers(user: string) {
  for (const id of await store(user, (a) => Object.keys(a.scratch ?? {}))) {
    await exclusive("transfer-" + id, () => erase(user, id));
  }
}
async function remove(user: string, t: Transfer) {
  await store(
    user,
    (a) => {
      (a.scratch ??= {})[t.id] = t.bytes;
      a.items = a.items.filter((x) => x.id !== t.id);
    },
    true,
  );
  changed();
  await erase(user, t.id);
}
// In-flight estimates are UI only. Only acknowledged chunk offsets are persisted.
const percentages = new Map<string, number>();
export const transferPercent = (id: string) => percentages.get(id);
function report(t: Transfer, bytes?: number) {
  const percent =
    bytes === undefined ? undefined : Math.floor((100 * bytes) / t.bytes);
  if (percentages.get(t.id) === percent) return;
  if (percent === undefined) percentages.delete(t.id);
  else percentages.set(t.id, percent);
  transferEvents.dispatchEvent(new Event("bytes"));
}
const active = new Map<string, AbortController>();
export async function cancelTransfer(user: string, t: Transfer) {
  active.get(t.id)?.abort();
  await exclusive("transfer-" + t.id, async () => {
    if (!(await transfers(user)).some((x) => x.id === t.id)) return;
    await remove(user, t);
    void api(
      "/songs/transfers/" + t.id,
      "DELETE",
      undefined,
      AbortSignal.timeout(10000),
    ).catch(() => {});
  });
}
const mimes: Record<string, string> = {
  wav: "audio/wav",
  mp3: "audio/mpeg",
  flac: "audio/flac",
  m4a: "audio/mp4",
  mp4: "audio/mp4",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  pdf: "application/pdf",
  zip: "application/zip",
};
export async function enqueue(
  user: string,
  song: Song,
  arrangement: string,
  key: MusicalKey,
  kind: Transfer["kind"],
  file: File,
) {
  const ext = file.name.split(".").pop()!.toLowerCase();
  const mime = kind === "art" ? file.type : mimes[ext];
  if (
    !file.size ||
    typeof mime !== "string" ||
    !mime ||
    (kind === "art"
      ? !/^image\/(png|jpe?g|webp)$/.test(mime)
      : kind === "pdf"
        ? ext !== "pdf"
        : !(mime.startsWith("audio/") || (kind === "stem" && ext === "zip")))
  )
    throw new Error(tr("Unsupported file type"));
  if (
    file.size >
    (kind === "art" ? 5 : kind === "pdf" ? 100 : ext === "zip" ? 4096 : 1024) *
      1024 *
      1024
  )
    throw new Error(tr("File exceeds the upload size limit."));
  const t: Transfer = {
    id: createBrowserId(),
    songId: song.id,
    title: song.title,
    arrangement,
    key,
    kind,
    name: file.name.slice(-255),
    mime,
    bytes: file.size,
    offset: 0,
  };
  return exclusive("transfer-" + t.id, async () => {
    await store(
      user,
      (a) => {
        (a.scratch ??= {})[t.id] = t.bytes;
      },
      true,
    );
    try {
      for (let i = 0; i < file.size; i += chunk)
        await piece(t.id, i / chunk, "put", file.slice(i, i + chunk));
      await store(
        user,
        (a) => {
          if (a.scratch) delete a.scratch[t.id];
          a.items.push(t);
        },
        true,
      );
    } catch (err) {
      await erase(user, t.id).catch(() => {});
      throw err;
    }
    changed();
    return t;
  });
}
export async function localBytes(
  id: string,
  start: number,
  end: number,
  mime: string,
) {
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end <= start ||
    end > 4096 * 1024 * 1024
  )
    throw new Error(tr("Upload failed."));
  const pieces: Blob[] = [];
  for (let n = Math.floor(start / chunk); n * chunk < end; n++) {
    const blob = await piece(id, n, "get");
    if (!blob) throw new Error(tr("Upload failed."));
    pieces.push(blob.slice(Math.max(0, start - n * chunk), end - n * chunk));
  }
  const data = new Blob(pieces, { type: mime });
  if (data.size !== end - start) throw new Error(tr("Upload failed."));
  return data;
}
export function withTransfers(song: Song, items: Transfer[]): Song {
  const pending = items.filter((x) => x.songId === song.id);
  if (!pending.length) return song;
  const arrangements = song.arrangements.map((a) => {
    const files = pending.filter((x) => x.arrangement === a.id);
    const art = files.filter((x) => x.kind === "art").at(-1);
    const resources: Resource[] = [...a.resources];
    for (const t of files) {
      if (
        t.kind === "art" ||
        t.mime === "application/zip" ||
        resources.some((r) => r.id === t.id)
      )
        continue;
      resources.push({
        id: t.id,
        kind: t.kind,
        musicalKey: t.key,
        name: t.name,
        mime: t.mime,
        bytes: t.bytes,
        part: t.kind === "stem" ? inferStemPart(t.name) : null,
        local: true,
      });
    }
    return {
      ...a,
      resources,
      albumArtVersion: art
        ? "upload:" + art.id + ":" + art.bytes
        : a.albumArtVersion,
    };
  });
  return {
    ...song,
    arrangements,
    albumArt: arrangements
      .flatMap((a) =>
        a.albumArtVersion
          ? [{ arrangementId: a.id, version: a.albumArtVersion }]
          : [],
      )
      .slice(0, 2),
  };
}
async function update(user: string, t: Transfer, patch: Partial<Transfer>) {
  await store(
    user,
    (a) => {
      const current = a.items.find((x) => x.id === t.id);
      if (!current) throw new Error(tr("Upload failed."));
      Object.assign(current, patch);
    },
    true,
  );
  transferEvents.dispatchEvent(new Event("progress"));
}
export async function retryTransfer(user: string, t: Transfer) {
  await update(user, t, { error: undefined });
  changed();
}

export async function syncTransfers(user: string, signal: AbortSignal) {
  await recoverTransfers(user);
  const pending = await pendingSongs(user);
  let transient = false;
  for (const t of await transfers(user)) {
    signal.throwIfAborted();
    if (
      t.error ||
      pending.some(
        (d) =>
          d.songId === t.songId &&
          (d.edit.kind === "song" || d.edit.id === t.arrangement),
      )
    )
      continue;
    const controller = new AbortController();
    await exclusive("transfer-" + t.id, async () => {
      if (
        signal.aborted ||
        !(await transfers(user)).some((x) => x.id === t.id && !x.error)
      )
        return;
      active.set(t.id, controller);
      report(t, t.offset);
      const bounded = (ms = 60000) =>
        AbortSignal.any([signal, controller.signal, AbortSignal.timeout(ms)]);
      const path = "/songs/transfers/" + t.id;
      try {
        const { arrangement, key, kind, name, mime, bytes } = t;
        type Status = { done: boolean; offset: number };
        let status = await api<Status>(
          path,
          "PUT",
          { arrangement, key, kind, name, mime, bytes },
          bounded(),
        );
        await update(user, t, { offset: status.offset });
        report(t, status.offset);
        while (!status.done && status.offset < t.bytes) {
          const offset = status.offset;
          const content = await localBytes(
            t.id,
            offset,
            Math.min(t.bytes, offset + chunk),
            t.mime,
          );
          const body = new FormData();
          body.append("file", content, "chunk");
          const url = path + "?offset=" + offset;
          status =
            typeof XMLHttpRequest === "undefined"
              ? await api<Status>(url, "POST", body, bounded())
              : await uploadForm<Status>(
                  url,
                  body,
                  (p) => report(t, offset + (content.size * p) / 100),
                  undefined,
                  bounded(),
                );
          if (status.offset <= offset) throw new Error(tr("Upload failed."));
          await update(user, t, { offset: status.offset });
          report(t, status.offset);
        }
        if (!status.done)
          await api(path + "/finish", "POST", undefined, bounded(300000));
        const song = await loadSong(user, t.songId, false, bounded());
        songEvents.dispatchEvent(new CustomEvent("synced", { detail: song }));
        await remove(user, t);
      } catch (e) {
        if (signal.aborted || controller.signal.aborted) return;
        if (
          retryable(e) &&
          !(e instanceof Error && e.message === tr("Upload failed."))
        )
          transient = true;
        else
          await update(user, t, {
            error: e instanceof ApiError ? e.message : tr("Upload failed."),
          });
      } finally {
        active.delete(t.id);
        report(t);
      }
    });
    if (transient) break;
  }
  return transient;
}
