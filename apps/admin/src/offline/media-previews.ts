import {
  mediaThumbnailUrl,
  mediaUrl,
  type MediaAssetReference,
} from "@church/slides-model";
import { cachedAsset } from "../slides/assets";
import { previewBlob, warmPreviews, type Preview } from "./preview-cache";

type Asset = MediaAssetReference & { mime?: string };
function previewFor(asset: Asset): Preview | undefined {
  if (asset.kind !== "image" && asset.kind !== "video") return;
  // Sanitized vector images scale directly. Never treat a raster thumbnail as slide content.
  if (asset.kind === "image" && asset.mime === "image/svg+xml") {
    const url = mediaUrl(asset);
    return { key: url, url, mime: asset.mime };
  }
  const url = mediaThumbnailUrl(asset);
  return { key: url, url };
}
export function warmMediaPreviews(
  assets: Asset[],
  signal = new AbortController().signal,
) {
  return warmPreviews(
    assets.flatMap((a) => previewFor(a) ?? []),
    signal,
  );
}
export async function mediaPreview(asset: Asset, offline: boolean) {
  const preview = previewFor(asset);
  if (!preview) return;
  const blob = await previewBlob(preview, offline).catch(() => undefined);
  if (blob) return blob;
  if (asset.kind === "image" && preview.url !== mediaUrl(asset))
    return cachedAsset(mediaUrl(asset), 60000);
}

export function offlinePickerAssets<T extends Asset>(
  assets: T[],
  saved: Set<string>,
  prepared?: (url: string) => boolean,
): (T & { previewOnly?: boolean })[] {
  return assets.flatMap<T & { previewOnly?: boolean }>((asset) => {
    const content = mediaUrl(asset);
    if (saved.has(content) || prepared?.(content)) return [asset];
    const preview = previewFor(asset);
    if (!preview || !(saved.has(preview.key) || prepared?.(preview.key)))
      return [];
    // Video slides store the asset ID. Playback preparation loads the original
    // independently, so a cached poster is enough to choose the video.
    return asset.kind === "video" ? [asset] : [{ ...asset, previewOnly: true }];
  });
}
