import { t as tr } from "../i18n";
import { pcmSample, type PcmFormat } from "./pcm";
type Pending = {
  resolve: (channels: Float32Array[]) => void;
  reject: (error: unknown) => void;
  cleanup: () => void;
};
let worker: Worker | null = null,
  unavailable = false,
  sequence = 0;
const pending = new Map<number, Pending>();
function getWorker() {
  if (unavailable || typeof Worker === "undefined") return null;
  if (!worker) {
    try {
      worker = new Worker(new URL("./pcm-worker.ts", import.meta.url), {
        type: "module",
      });
      worker.onmessage = ({
        data,
      }: MessageEvent<{
        id: number;
        channels: Float32Array[];
        error?: string;
      }>) => {
        const job = pending.get(data.id);
        if (!job) return;
        pending.delete(data.id);
        job.cleanup();
        if (data.error) job.reject(new Error(data.error));
        else job.resolve(data.channels);
      };
      worker.onerror = () => {
        unavailable = true;
        worker?.terminate();
        worker = null;
        for (const job of pending.values()) {
          job.cleanup();
          job.reject(new Error(tr("Audio conversion worker is unavailable.")));
        }
        pending.clear();
      };
    } catch {
      unavailable = true;
    }
  }
  return worker;
}
async function fallback(
  data: ArrayBuffer,
  info: PcmFormat,
  signal: AbortSignal,
) {
  const view = new DataView(data),
    frames = data.byteLength / info.blockAlign;
  const channels = Array.from(
    { length: info.channels },
    () => new Float32Array(frames),
  );
  let yieldedAt = performance.now();
  for (let start = 0; start < frames; start += 8192) {
    signal.throwIfAborted();
    for (let channel = 0; channel < info.channels; channel++)
      for (let frame = start; frame < Math.min(frames, start + 8192); frame++)
        channels[channel][frame] = pcmSample(
          view,
          frame * info.blockAlign + (channel * info.bits) / 8,
          info.format,
          info.bits,
        );
    if (performance.now() - yieldedAt > 4) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      yieldedAt = performance.now();
    }
  }
  signal.throwIfAborted();
  return channels;
}
export async function decodePcm(
  data: ArrayBuffer,
  info: PcmFormat,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const target = getWorker();
  if (!target) return fallback(data, info, signal);
  // Keep the source view attached so a blocked/failed worker can fall back.
  try {
    return await new Promise<Float32Array[]>((resolve, reject) => {
      const id = ++sequence;
      const abort = () => {
        pending.delete(id);
        reject(signal.reason);
      };
      signal.addEventListener("abort", abort, { once: true });
      const cleanup = () => signal.removeEventListener("abort", abort);
      pending.set(id, { resolve, reject, cleanup });
      try {
        target.postMessage({ id, data, info });
      } catch (error) {
        pending.delete(id);
        cleanup();
        reject(error);
      }
    });
  } catch (error) {
    signal.throwIfAborted();
    return fallback(data, info, signal);
  }
}
