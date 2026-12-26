import {
  collection,
  nativeFiles,
  readAttachment,
  type Attachment,
} from "../platform/files";
import * as browser from "./asset-store.js";
export { useStoragePort } from "../platform/files";

type Asset = {
  accessed: number;
  version?: string;
  attachments: { blob: Attachment };
};
const assets = collection<Asset>("assets");
const expired = (item: Asset) => Date.now() - item.accessed >= 14 * 86400000;
export function prune() {
  if (!nativeFiles) return browser.prune();
  return assets((rows) => {
    for (const [url, item] of rows) if (expired(item)) rows.delete(url);
  });
}
export function putAsset(url: string, blob: Blob, version?: string) {
  if (!nativeFiles) return browser.putAsset(url, blob, version);
  return assets(async (rows, attach) => {
    rows.set(url, {
      version,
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
    return { blob, version: item.version };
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
        !retained.has(url) &&
        (removed ? removed.has(url) : url.startsWith("/api/media/assets/"))
      )
        rows.delete(url);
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
          attachments: { blob },
        },
      ]) => ({ url, accessed, bytes: blob.size, mime: blob.type }),
    ),
  );
}
export function removeNativeAsset(url: string) {
  return assets((rows) => rows.delete(url));
}
