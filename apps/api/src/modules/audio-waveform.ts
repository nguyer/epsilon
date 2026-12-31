import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  FilesystemStorage,
  materialize,
  type MediaStorage,
} from "../storage.js";

const execute = promisify(execFile);
const formats = new Map([
  ["audio/wav", "wav"],
  ["audio/x-wav", "wav"],
  ["audio/mpeg", "mp3"],
  ["audio/flac", "flac"],
  ["audio/x-flac", "flac"],
  ["audio/ogg", "ogg"],
  ["audio/mp4", "mov"],
]);

// A byte per 20 ms, with a square-root scale to retain quieter parts.
// Measure all channels before combining to avoid stereo cancellation.
export async function waveformPeaks(path: string, mime: string) {
  const format = formats.get(mime);
  if (!format) throw new Error("Unsupported audio format");
  const { stdout } = await execute(
    "ffmpeg",
    [
      "-nostdin",
      "-loglevel",
      "error",
      "-max_alloc",
      "134217728",
      "-threads",
      "1",
      "-protocol_whitelist",
      "file,pipe",
      "-f",
      format,
      "-i",
      path,
      "-map",
      "0:a:0",
      "-af",
      "aresample=48000,asetnsamples=n=960:p=0,astats=metadata=1:reset=1:measure_perchannel=none:measure_overall=Peak_level,ametadata=print:key=lavfi.astats.Overall.Peak_level:file=-",
      "-f",
      "null",
      "-",
    ],
    { timeout: 60000, killSignal: "SIGKILL", maxBuffer: 16 * 1024 * 1024 },
  );
  const values = Array.from(
    stdout.matchAll(/Peak_level=([^\s]+)/g),
    ([, db]) => Math.min(255, Math.round(255 * 10 ** (Number(db) / 40))) || 0,
  );
  if (!values.length) throw new Error("Empty waveform");
  return Buffer.from(values);
}

export function createWaveforms(storage: MediaStorage) {
  const cache = new Map<string, Buffer>();
  const pending = new Map<string, Promise<Buffer>>();
  async function generate(key: string, mime: string) {
    if (storage instanceof FilesystemStorage)
      return waveformPeaks(storage.path(key), mime);
    const file = await materialize(storage, key, AbortSignal.timeout(120000));
    try {
      return await waveformPeaks(file.path, mime);
    } finally {
      await file.release();
    }
  }
  return async (key: string, mime: string) => {
    const hit = cache.get(key) ?? pending.get(key);
    if (hit) return hit;
    if (pending.size >= 4) return null;
    const job = generate(key, mime);
    pending.set(key, job);
    try {
      const peaks = await job;
      if (cache.size >= 128) cache.delete(cache.keys().next().value!);
      cache.set(key, peaks);
      return peaks;
    } finally {
      pending.delete(key);
    }
  };
}
