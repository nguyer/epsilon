import type { Resource } from "@church/music-model";
import type { SavedAudio } from "../audio/device-store";
import { audioStorageId, audioBlockCount } from "../audio/range-cache";
export function serviceAudioSaved(
  resources: readonly Resource[],
  files: readonly SavedAudio[],
) {
  return (
    resources.length > 0 &&
    resources.every(
      (resource) =>
        resource.local ||
        files.some(
          (file) =>
            file.id === audioStorageId(resource) &&
            file.bytes === resource.bytes &&
            file.savedBytes === resource.bytes &&
            file.savedBlocks === audioBlockCount(resource.bytes),
        ),
    )
  );
}
export function trackDownloaded(
  resources: readonly Resource[],
  files: readonly SavedAudio[],
) {
  // Legacy saved files predate the explicit download flag.
  return serviceAudioSaved(
    resources,
    files.filter((file) => file.downloaded !== false),
  );
}
export const storageSize = (bytes: number) =>
  bytes >= 1024 ** 3
    ? `${(bytes / 1024 ** 3).toFixed(1)} GB`
    : `${Math.round(bytes / 1024 ** 2)} MB`;

// The range cache processes unique files in order. Count only bytes belonging
// to this row, even when a service job spans several songs and shared pads.
export function audioDownloadStatus(
  resources: Resource[],
  saved: SavedAudio[],
  job: Resource[],
  fraction: number | null,
) {
  const unique = [...new Map(resources.map((r) => [r.id, r])).values()];
  const active = new Map<string, number>();
  let remaining = (fraction ?? 0) * job.reduce((n, r) => n + r.bytes, 0);
  for (const file of job) {
    active.set(file.id, Math.min(file.bytes, Math.max(0, remaining)));
    remaining -= file.bytes;
  }
  let bytes = 0,
    total = 0;
  for (const file of unique) {
    total += file.bytes;
    bytes += trackDownloaded([file], saved)
      ? file.bytes
      : (active.get(file.id) ?? 0);
  }
  return {
    progress: total ? bytes / total : 0,
    ready: trackDownloaded(unique, saved),
  };
}
