import { createWriteStream } from "node:fs";
import { type Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { openPromise, type Entry, type ZipFile } from "yauzl";
import { temporaryMediaFile } from "../storage.js";
import { RequestError } from "./planning.js";

import type { Database } from "@church/database";
import { getMediaUploadSettings } from "./media-upload-settings.js";
export async function stemZipLimit(db: Database) {
  return (await getMediaUploadSettings(db)).stemZipUploadLimitMb * 1024 * 1024;
}
export const audioLimit = 1024 ** 3;
export const audioFormats = new Map(
  Object.entries({
    wav: "audio/wav",
    mp3: "audio/mpeg",
    flac: "audio/flac",
    ogg: "audio/ogg",
    oga: "audio/ogg",
    m4a: "audio/mp4",
    mp4: "audio/mp4",
  }),
);
export const isZip = (name: string) => /\.zip$/i.test(name);
export const invalidZip = () =>
  new RequestError(
    400,
    "Use a valid ZIP with 1–64 audio files at the top level and no folders.",
  );
type Progress = (bytes: number) => Promise<void> | undefined;

async function inspect(zip: ZipFile) {
  const files: Array<{ entry: Entry; filename: string; mime: string }> = [];
  const seen = new Set<string>();
  let total = 0;
  if (zip.entryCount > 65) throw invalidZip();
  for await (const entry of zip.eachEntry()) {
    const filename = entry.fileName.normalize("NFC");
    if (filename === ".DS_Store") continue;
    const mime = audioFormats.get(filename.split(".").pop()!.toLowerCase());
    const type = (entry.externalFileAttributes >>> 16) & 0xf000;
    if (
      !mime ||
      !filename.includes(".") ||
      filename.length > 255 ||
      /[\\/:\x00-\x1f]/.test(filename) ||
      (type !== 0 && type !== 0x8000) ||
      entry.externalFileAttributes & 16 ||
      entry.isEncrypted() ||
      ![0, 8].includes(entry.compressionMethod) ||
      !entry.uncompressedSize ||
      seen.has(filename.toLowerCase()) ||
      files.length >= 64
    )
      throw invalidZip();
    total += entry.uncompressedSize;
    if (entry.uncompressedSize > audioLimit || total > 4 * audioLimit)
      throw new RequestError(
        413,
        "ZIP exceeds 1 GiB per stem or 4 GiB of extracted audio.",
      );
    seen.add(filename.toLowerCase());
    files.push({ entry, filename, mime });
  }
  if (!files.length) throw invalidZip();
  return files;
}

// Stage the compressed input once for random access. Entry names are metadata only.
export async function* stemFiles(
  archiveLimit: number,
  input: {
    stream: Readable;
    truncated?: boolean;
    progress?: Progress;
    onEntries?: (names: string[]) => Promise<void>;
  },
) {
  const temp = await temporaryMediaFile();
  let zip: ZipFile | undefined;
  try {
    let bytes = 0;
    await pipeline(
      input.stream,
      new Transform({
        transform(chunk, _enc, cb) {
          bytes += chunk.length;
          if (bytes > archiveLimit)
            return cb(
              new RequestError(413, "File exceeds the upload size limit."),
            );
          const pending = input.progress?.(bytes);
          if (pending) pending.then(() => cb(null, chunk), cb);
          else cb(null, chunk);
        },
      }),
      createWriteStream(temp.path, { flags: "wx" }),
    );
    if (input.truncated)
      throw new RequestError(413, "File exceeds the upload size limit.");
    zip = await openPromise(temp.path, {
      autoClose: false,
      strictFileNames: true,
      validateEntrySizes: true,
    }).catch(() => {
      throw invalidZip();
    });
    const files = await inspect(zip).catch((error) => {
      throw error instanceof RequestError ? error : invalidZip();
    });
    await input.onEntries?.(files.map((f) => f.filename));
    for (const { entry, filename, mime } of files) {
      const stream = await zip.openReadStreamPromise(entry).catch(() => {
        throw invalidZip();
      });
      // The inflater can fail before the consumer has opened its staging file.
      // pipeline also checks the stored stream error when it attaches.
      stream.on("error", () => {});
      try {
        yield { filename, mime, stream, expected: entry };
      } finally {
        stream.destroy();
      }
    }
  } finally {
    zip?.close();
    await temp.release();
  }
}
