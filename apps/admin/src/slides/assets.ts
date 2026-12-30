import { platform } from "../platform";
export { hasSoundtrack } from "./video-audio";
import {
  fingerprint,
  trackFingerprint,
  fingerprintChunk,
} from "./resource-fingerprint";
import {
  adoptVideoFile,
  sweepVideos,
  releaseVideoFile,
  videoKey,
  largeVideo,
  diskKey,
} from "../platform/video-files";
export { streamVideo } from "../platform/video-files";
import { blobChecksum } from "../offline/integrity";
import {
  collection,
  nativeFiles,
  readAttachment,
  type Attachment,
} from "../platform/files";
import * as browser from "./asset-store.js";
export { budgetClient } from "../offline/budget-port";
export { blobChecksum };
export { useStoragePort } from "../platform/files";

type Asset = {
  fingerprint?: string;
  checksum?: number;
  pending?: boolean;
  keep?: string[];
  accessed: number;
  version?: string;
  attachments: { blob: Attachment; playback?: Attachment };
};
const assets = collection<Asset>("assets");
const expired = (item: Asset) =>
  !item.pending &&
  !item.keep?.length &&
  Date.now() - item.accessed >= 14 * 86400000;
export function prune() {
  if (!nativeFiles) {
    void sweepVideos(new Set()).catch(() => {});
    return browser.prune();
  }
  return assets((rows) => {
    for (const [url, item] of rows) if (expired(item)) rows.delete(url);
    return new Set([...rows.values()].map((row) => row.attachments.blob.file));
  }).then((keep) => sweepVideos(keep).catch(() => {}));
}
export async function putAsset(
  url: string,
  blob: Blob,
  version?: string,
  pending = false,
  missingOnly = false,
) {
  let fingerprint: string | undefined = globalThis.crypto?.subtle
    ? ""
    : undefined;
  const checksum = await blobChecksum(blob, undefined, async (data) => {
    if (fingerprint !== undefined)
      fingerprint = await fingerprintChunk(fingerprint, data).catch(
        () => undefined,
      );
  });
  if (missingOnly) {
    trackFingerprint(blob, { digest: fingerprint });
    return storeVerifiedAsset(url, blob, checksum);
  }
  if (!nativeFiles)
    return browser.putAsset(url, blob, version, pending, checksum, fingerprint);
  const disk = videoKey(blob);
  return assets(async (rows, attach) => {
    rows.set(url, {
      version,
      checksum,
      fingerprint,
      keep: rows.get(url)?.keep,
      pending,
      accessed: Date.now(),
      attachments: {
        blob: disk
          ? { file: disk, size: blob.size, type: blob.type }
          : await attach(blob),
      },
    });
    return true;
  });
}
// Publish only missing assets. An upload, repair or ordinary download can
// finish during a long transfer and always takes precedence over a peer.
export async function storeVerifiedAsset(
  url: string,
  blob: Blob,
  checksum: number,
) {
  const digest = fingerprint(blob);
  if (!blob.size || digest?.length !== 44) return false;
  const metadata = {
    accessed: Date.now(),
    checksum,
    fingerprint: digest,
    version: blob.type.startsWith("video/") ? crypto.randomUUID() : undefined,
  };
  const disk = videoKey(blob);
  if (nativeFiles) {
    const saved = await assets(async (rows, attach) => {
      if (rows.has(url)) return false;
      rows.set(url, {
        ...metadata,
        attachments: {
          blob: disk
            ? { file: disk, size: blob.size, type: blob.type }
            : await attach(blob),
        },
      });
      return true;
    });
    if (saved && disk) adoptVideoFile(blob);
    return saved;
  }
  return !!(await browser.transaction((store) => {
    const request = store.getKey(url);
    let saved = false;
    request.onsuccess = () => {
      if (request.result !== undefined) return;
      store.add({ url, blob, ...metadata });
      saved = true;
    };
    return () => saved;
  }));
}
// IndexedDB snapshots the file on commit. Only remove the staging file
// after switching the player to that snapshot. Native indexes own it directly.
export async function releaseStagingFile(url: string, blob: Blob) {
  if (nativeFiles || !videoKey(blob)) return blob;
  const cached = await browser.cachedAsset(url, 60000);
  if (cached?.size !== blob.size) return blob;
  releaseVideoFile(blob);
  return cached;
}
export function cachedAssetRecord(url: string, touchInterval = 0) {
  if (!nativeFiles) return browser.cachedAssetRecord(url, touchInterval);
  return assets(async (rows) => {
    const item = rows.get(url);
    if (!item) return;
    if (expired(item)) {
      rows.delete(url);
      return;
    }
    const ref = item.attachments.blob;
    const blob = await readAttachment("assets", ref);
    const migrated = videoKey(blob);
    if (migrated && !diskKey(ref.file) && largeVideo(ref.size, ref.type))
      ref.file = migrated;
    if (Date.now() - item.accessed >= touchInterval) item.accessed = Date.now();
    return {
      blob,
      version: item.version,
      checksum: item.checksum,
      fingerprint: item.fingerprint,
      pending: item.pending,
    };
  });
}
export async function cachedAsset(url: string, touchInterval = 0) {
  const entry = await cachedAssetRecord(url, touchInterval);
  if (!entry) return;
  const { blob, version, fingerprint } = entry;
  trackFingerprint(blob, {
    digest: fingerprint,
    save: async (digest) => {
      // Legacy video downloads have a random per-write version. Do not attach
      // results of a long comparison to a replacement at the same URL.
      if (!version || !blob.type.startsWith("video/")) return;
      if (nativeFiles)
        return assets((rows) => {
          const row = rows.get(url);
          if (
            row &&
            row.version === version &&
            row.attachments.blob.size === blob.size
          )
            row.fingerprint = digest;
        });
      return browser.transaction((store) => {
        const read = store.get(url);
        read.onsuccess = () => {
          const row = read.result;
          if (row?.version === version && row.blob.size === blob.size)
            store.put({ ...row, fingerprint: digest });
        };
      });
    },
  });
  return blob;
}
export function storeGeneratedThumbnail(
  url: string,
  videoUrl: string,
  blob: Blob,
) {
  if (!nativeFiles) return browser.storeGeneratedThumbnail(url, videoUrl, blob);
  return assets(async (rows, attach) => {
    const existing = rows.get(url);
    if (rows.has(videoUrl) && (!existing || expired(existing)))
      rows.set(url, {
        accessed: Date.now(),
        attachments: { blob: await attach(blob) },
      });
  });
}
export function clearPresentationMedia(
  retained: Set<string>,
  removed?: Set<string>,
) {
  if (!nativeFiles) return browser.clearPresentationMedia(retained, removed);
  return assets((rows) => {
    for (const url of rows.keys())
      if (
        !rows.get(url)?.pending &&
        !retained.has(url) &&
        (removed ? removed.has(url) : url.startsWith("/api/media/assets/"))
      )
        rows.delete(url);
  });
}
export async function releaseUpload(url: string, discard = false) {
  if (nativeFiles)
    return assets((rows) => {
      const item = rows.get(url);
      if (item?.pending) {
        if (discard) rows.delete(url);
        else item.pending = false;
      }
    });
  return browser.transaction((store) => {
    const req = store.get(url);
    req.onsuccess = () => {
      if (req.result?.pending) {
        if (discard) store.delete(url);
        else store.put({ ...req.result, pending: false });
      }
    };
  });
}
export function nativeAssetSizes() {
  return assets((rows) =>
    Array.from(
      rows,
      ([
        url,
        {
          accessed,
          pending,
          keep,
          attachments: { blob, playback },
        },
      ]) => ({
        url,
        accessed,
        pending,
        retained: !!keep?.length,
        bytes: blob.size + (playback?.size ?? 0),
        mime: blob.type,
      }),
    ),
  );
}
export function removeLooseAssets(urls: Set<string>, before = Infinity) {
  const removable = (
    row: { pending?: boolean; keep?: string[]; accessed: number } | undefined,
  ) => row && !row.pending && !row.keep?.length && row.accessed < before;
  if (nativeFiles)
    return assets((rows) => {
      let count = 0;
      for (const url of urls)
        if (removable(rows.get(url)) && rows.delete(url)) count++;
      return count;
    });
  return browser.transaction((store) => {
    let count = 0;
    for (const url of urls) {
      const request = store.get(url);
      request.onsuccess = () => {
        if (removable(request.result)) {
          store.delete(url);
          count++;
        }
      };
    }
    return () => count;
  });
}

export async function retainAssets(user: string, urls: Set<string>) {
  function change(item: { keep?: string[] }, url: string) {
    const keep = new Set(item.keep);
    if (keep.has(user) === urls.has(url)) return false;
    if (urls.has(url)) keep.add(user);
    else keep.delete(user);
    item.keep = [...keep];
    return true;
  }
  if (nativeFiles)
    return assets((rows) => {
      for (const [url, item] of rows) change(item, url);
    });
  return browser.transaction((store) => {
    const cursor = store.openCursor();
    cursor.onsuccess = () => {
      const row = cursor.result;
      if (!row) return;
      if (change(row.value, row.value.url)) row.update(row.value);
      row.continue();
    };
  });
}

// Large videos may live in OPFS, which native players cannot open. Keep
// the native copy on the same cache row so replacement and eviction own both.
export async function nativeMovie(url: string, blob: Blob, version?: string) {
  const ext = new Map([
    ["video/mp4", "mp4"],
    ["video/quicktime", "mov"],
    ["video/x-m4v", "m4v"],
    ["video/webm", "webm"],
  ]).get(blob.type.split(";")[0]!);
  if (!nativeFiles || !ext || (ext === "webm" && platform.host !== "android"))
    return;
  return assets(async (rows, attach) => {
    const row = rows.get(url);
    if (!row || row.attachments.blob.size !== blob.size) return;
    const digest = fingerprint(blob);
    if (digest && digest !== row.fingerprint) return;
    const ref = row.attachments.blob;
    if (version && version !== row.version) return;
    if (diskKey(ref.file) && !version && !digest && videoKey(blob) !== ref.file)
      return;
    const native = diskKey(ref.file)
      ? (row.attachments.playback ??= await attach(blob))
      : ref;
    return { key: native.file, ext };
  });
}
