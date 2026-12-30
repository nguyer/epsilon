import type { AlbumArt } from "@church/music-model";
import { previewBlob, warmPreviews } from "./preview-cache";

export const artPrefix = "album-art:";

export const albumCacheKey = (account: string, version: string) =>
  artPrefix + account + ":" + version;
export const coverUrl = ({ arrangementId, version }: AlbumArt) =>
  "/api/arrangements/" +
  encodeURIComponent(arrangementId) +
  "/album-art/" +
  encodeURIComponent(version);
type Item = { arrangementId?: string | null; albumArtVersion?: string | null };
export function serviceCovers(items: Item[]): AlbumArt[] {
  return items.flatMap((item) =>
    item.arrangementId && item.albumArtVersion
      ? [{ arrangementId: item.arrangementId, version: item.albumArtVersion }]
      : [],
  );
}
type Entry = {
  albumArt?: AlbumArt[];
  arrangements: { id: string; albumArtVersion?: string | null }[];
};
export function songCovers(songs: Entry[]): AlbumArt[] {
  return songs.flatMap((song) => [
    ...(song.albumArt ?? []),
    ...song.arrangements.flatMap((a) =>
      a.albumArtVersion
        ? [{ arrangementId: a.id, version: a.albumArtVersion }]
        : [],
    ),
  ]);
}

// The server versions artwork by image content, including across arrangements.
export async function albumImage(
  account: string,
  cover: AlbumArt,
  offline: boolean,
  signal?: AbortSignal,
) {
  if (!account || !cover.version || cover.version.startsWith("upload:")) return;
  const id = albumCacheKey(account, cover.version);
  return previewBlob({ key: id, url: coverUrl(cover) }, offline, signal);
}
export function warmArtwork(
  account: string,
  covers: AlbumArt[],
  signal: AbortSignal,
) {
  return warmPreviews(
    covers
      .filter((c) => c.version && !c.version.startsWith("upload:"))
      .map((cover) => ({
        key: albumCacheKey(account, cover.version),
        url: coverUrl(cover),
      })),
    signal,
  );
}
