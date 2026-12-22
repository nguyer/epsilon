import { t as tr } from "./i18n";

export const mediaAudioAccept =
  ".mp3,.wav,.m4a,.flac,.ogg,.opus,audio/mpeg,audio/wav,audio/mp4,audio/flac,audio/ogg";

export type MediaUploadSettings = {
  mediaUploadLimitMb: number;
  stemZipUploadLimitMb: number;
};

export function validateMediaUpload(files: File[], limitMb: number) {
  for (const file of files) {
    if (file.size > limitMb * 1024 * 1024)
      throw new Error(
        tr("{v0} exceeds the upload limit of {v1} MB.", {
          v0: file.name,
          v1: limitMb,
        }),
      );
    if (
      (file.type === "image/svg+xml" || /\.svg$/i.test(file.name)) &&
      file.size > 5 * 1024 * 1024
    )
      throw new Error(
        tr("{v0} is larger than the 5 MB SVG limit.", { v0: file.name }),
      );
  }
}
