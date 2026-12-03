import type { Resource } from "@church/music-model";
import type { SavedAudio } from "../audio/device-store";
import { audioBlockCount } from "../audio/range-cache";
export function serviceAudioSaved(
  resources: readonly Resource[],
  files: readonly SavedAudio[],
) {
  return (
    resources.length > 0 &&
    resources.every((resource) =>
      files.some(
        (file) =>
          file.id === resource.id &&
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
