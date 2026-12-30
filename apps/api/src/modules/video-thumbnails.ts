import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, rename, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
const execute = promisify(execFile);
const inputFormats = new Map([
  ["video/mp4", "mov"],
  ["video/quicktime", "mov"],
  ["video/webm", "matroska"],
  ["image/jpeg", "jpeg_pipe"],
  ["image/png", "png_pipe"],
  ["image/gif", "gif"],
  ["image/webp", "webp_pipe"],
]);
type Visual = { id: string; mime: string };
export function createVideoThumbnails(
  directory: string,
  publish: (
    id: string,
    temporary: string,
    destination: string,
  ) => Promise<void> = async (_id, temporary, destination) => {
    await rename(temporary, destination);
  },
  source: (
    asset: Visual,
    signal: AbortSignal,
  ) => Promise<{ path: string; release: () => Promise<void> }> = async (
    asset,
  ) => ({
    path: join(directory, "projection", asset.id),
    release: async () => {},
  }),
) {
  const running = new Map<string, Promise<string>>();
  const waiting: { run(): void; reject(error: Error): void }[] = [];
  const controllers = new Set<AbortController>();
  let stopping = false;
  let active = 0;
  async function generate(asset: Visual, destination: string) {
    const format = inputFormats.get(asset.mime);
    if (!format) throw new Error("Unsupported thumbnail format");
    const folder = join(directory, "thumbnails");
    const temporary = join(folder, `${asset.id}.${randomUUID()}.tmp`);
    const controller = new AbortController();
    controllers.add(controller);
    let input: { path: string; release(): Promise<void> } | undefined;
    try {
      await mkdir(folder, { recursive: true });
      controller.signal.throwIfAborted();
      input = await source(asset, controller.signal);
      await execute(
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
          "file,pipe",
          // Restrict the demuxer to the format recognized when uploading.
          "-f",
          format,
          "-i",
          input.path,
          "-map",
          "0:v:0",
          "-frames:v",
          "1",
          "-an",
          "-vf",
          "scale=480:270:force_original_aspect_ratio=decrease",
          "-threads",
          "1",
          "-c:v",
          "mjpeg",
          "-q:v",
          "3",
          "-f",
          "image2",
          "-y",
          temporary,
        ],
        {
          timeout: 20000,
          killSignal: "SIGKILL",
          maxBuffer: 128 * 1024,
          signal: controller.signal,
        },
      );
      const file = await stat(temporary);
      if (!file.size) throw new Error("Thumbnail unavailable.");
      await publish(asset.id, temporary, destination);
      return destination;
    } finally {
      await unlink(temporary).catch(() => {});
      await input?.release();
      controllers.delete(controller);
    }
  }
  function pump() {
    while (!stopping && active < 2 && waiting.length) {
      active++;
      waiting.shift()!.run();
    }
  }
  return {
    async close() {
      stopping = true;
      for (const job of waiting.splice(0))
        job.reject(new Error("Thumbnail service is stopping"));
      for (const controller of controllers) controller.abort();
      await Promise.allSettled([...running.values()]);
    },
    get(asset: Visual): Promise<string> {
      if (stopping)
        return Promise.reject(new Error("Thumbnail service is stopping"));
      const existing = running.get(asset.id);
      if (existing) return existing;
      const destination = join(directory, "thumbnails", `${asset.id}.jpg`);
      const promise = (async () => {
        const cached = await stat(destination).catch(() => null);
        if (stopping) throw new Error("Thumbnail service is stopping");
        if (cached?.size) return destination;
        return new Promise<string>((resolve, reject) => {
          waiting.push({
            reject,
            run: () => {
              void generate(asset, destination)
                .then(resolve, reject)
                .finally(() => {
                  active--;
                  pump();
                });
            },
          });
          pump();
        });
      })();
      running.set(asset.id, promise);
      void promise
        .finally(() => {
          if (running.get(asset.id) === promise) running.delete(asset.id);
        })
        .catch(() => {});
      return promise;
    },
  };
}
