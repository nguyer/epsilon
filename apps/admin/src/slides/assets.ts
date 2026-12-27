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
  checksum?: number;
  pending?: boolean;
  keep?: string[];
  accessed: number;
  version?: string;
  attachments: { blob: Attachment };
};
const assets = collection<Asset>("assets");
const expired = (item: Asset) =>
  !item.pending &&
  !item.keep?.length &&
  Date.now() - item.accessed >= 14 * 86400000;
export function prune() {
  if (!nativeFiles) return browser.prune();
  return assets((rows) => {
    for (const [url, item] of rows) if (expired(item)) rows.delete(url);
  });
}
export async function putAsset(
  url: string,
  blob: Blob,
  version?: string,
  pending = false,
) {
  const checksum = await blobChecksum(blob);
  if (!nativeFiles)
    return browser.putAsset(url, blob, version, pending, checksum);
  return assets(async (rows, attach) => {
    rows.set(url, {
      version,
      checksum,
      keep: rows.get(url)?.keep,
      pending,
      accessed: Date.now(),
      attachments: { blob: await attach(blob) },
    });
    return true;
  });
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
    const blob = await readAttachment("assets", item.attachments.blob);
    if (Date.now() - item.accessed >= touchInterval) item.accessed = Date.now();
    return {
      blob,
      version: item.version,
      checksum: item.checksum,
      pending: item.pending,
    };
  });
}
export async function cachedAsset(url: string, touchInterval = 0) {
  return (await cachedAssetRecord(url, touchInterval))?.blob;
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
          attachments: { blob },
        },
      ]) => ({
        url,
        accessed,
        pending,
        retained: !!keep?.length,
        bytes: blob.size,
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
