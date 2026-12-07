import { execFile } from "node:child_process";
const fail = (statusCode: number, message: string) =>
  Object.assign(new Error(message), { statusCode });
export const squarePhotoLimit = 5 * 1024 * 1024;
export async function profilePhoto(
  bytes: Buffer,
  albumArt = false,
): Promise<Buffer> {
  if (!bytes.length || bytes.length > squarePhotoLimit)
    throw fail(
      413,
      albumArt
        ? "Album art must be 5 MB or smaller."
        : "Profile pictures must be 5 MB or smaller.",
    );
  const codec = bytes
    .subarray(0, 8)
    .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    ? "png"
    : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
      ? "mjpeg"
      : bytes.toString("ascii", 0, 4) === "RIFF" &&
          bytes.toString("ascii", 8, 12) === "WEBP"
        ? "webp"
        : null;
  if (!codec)
    throw fail(
      415,
      albumArt
        ? "Choose PNG, JPEG or WebP album art."
        : "Choose a PNG, JPEG or WebP profile picture.",
    );
  try {
    const photo = await new Promise<Buffer>((resolve, reject) => {
      const child = execFile(
        "ffmpeg",
        [
          "-nostdin",
          "-hide_banner",
          "-loglevel",
          "error",
          "-max_alloc",
          "134217728",
          "-threads",
          "1",
          "-protocol_whitelist",
          "pipe",
          "-f",
          "image2pipe",
          "-c:v",
          codec,
          "-i",
          "pipe:0",
          "-frames:v",
          "1",
          "-an",
          "-vf",
          "scale=512:512:force_original_aspect_ratio=increase,crop=512:512,setsar=1",
          "-map_metadata",
          "-1",
          "-threads",
          "1",
          "-c:v",
          "mjpeg",
          "-q:v",
          "5",
          "-f",
          "image2pipe",
          "pipe:1",
        ],
        {
          timeout: 10000,
          killSignal: "SIGKILL",
          maxBuffer: 1024 * 1024,
          encoding: "buffer",
        },
        (error, output) => (error ? reject(error) : resolve(output)),
      );
      child.stdin?.on("error", () => {});
      child.stdin?.end(bytes);
    });
    if (
      !photo.length ||
      photo.length > 524288 ||
      photo[0] !== 255 ||
      photo[1] !== 216
    )
      throw new Error("Invalid photo");
    return photo;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      throw fail(
        503,
        albumArt
          ? "Album art processing is unavailable. Please try again later."
          : "Profile picture processing is unavailable. Please try again later.",
      );
    throw fail(
      415,
      "This picture could not be processed. Choose another image.",
    );
  }
}
