import { albumCacheKey } from "../offline/album-art";
import { capacity } from "../offline/capacity";
import { preferences } from "../offline/upcoming";
import { nativeFiles } from "../platform/files";
import { videoKey } from "../platform/video-files";
import { storeVerifiedAsset } from "./assets";
import { transferChecksum } from "./presentation-transfers";
import type { Permissions } from "./service-channel";

// Use the same server-scoped keys as an ordinary download, never a path
// chosen by the sender. Uncredentialed guests still get session playback.
export function peerAssetKey(
  account: string,
  url: string,
  type: string,
  permissions?: Permissions,
  cover?: { version: string },
) {
  if (!account || !permissions?.slides || !(permissions.expires > Date.now()))
    return;
  const mime = type.split(";")[0];
  if (cover) {
    if (
      mime === "image/jpeg" &&
      cover.version &&
      !cover.version.startsWith("upload:")
    )
      return albumCacheKey(account, cover.version);
    return;
  }
  if (
    /^\/api\/slides\/fonts\/face\?[^#]+$/.test(url) &&
    mime?.startsWith("font/")
  )
    return url;
  if (!/^\/api\/media\/assets\/[\w-]+\/(content|thumbnail)$/.test(url)) return;
  if (/^image\/(png|jpeg|webp|gif|avif)$/.test(mime)) return url;
  if (
    url.endsWith("/content") &&
    (mime === "application/pdf" || /^video\/[\w.+-]+$/.test(mime))
  )
    return url;
}

export async function cachePeerAsset(
  account: string,
  url: string,
  blob: Blob,
  permissions?: Permissions,
  cover?: { version: string },
) {
  const sum = transferChecksum(blob);
  if (sum === undefined) return false;
  const key = peerAssetKey(account, url, blob.type, permissions, cover);
  if (!key) return false;
  // A native video is already included in the storage estimate. Publishing
  // it only writes metadata. A browser needs room for the IndexedDB copy.
  if (preferences(account).limitGB > 0) {
    const free = await capacity(account);
    if (free === 0 || (!(nativeFiles && videoKey(blob)) && blob.size > free))
      return false;
  }
  return storeVerifiedAsset(key, blob, sum);
}
