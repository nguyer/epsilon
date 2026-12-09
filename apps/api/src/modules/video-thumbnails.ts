import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, rename, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
const execute = promisify(execFile);
type Video = { id: string; mime: string };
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
    video: Video,
    signal: AbortSignal,
  ) => Promise<{ path: string; release: () => Promise<void> }> = async (
    video,
  ) => ({
    path: join(directory, "projection", video.id),
    release: async () => {},
  }),
) {
  const running = new Map<string, Promise<string>>();
  const waiting: { run(): void; reject(error: Error): void }[] = [];
  const controllers = new Set<AbortController>();
  let stopping = false;
  let active = 0;
  async function generate(video: Video, destination: string) {
    const folder = join(directory, "thumbnails");
    const temporary = join(folder, `${video.id}.${randomUUID()}.tmp`);
    const controller = new AbortController();
    controllers.add(controller);
    let input: { path: string; release(): Promise<void> } | undefined;
    try {
      await mkdir(folder, { recursive: true });
      controller.signal.throwIfAborted();
      input = await source(video, controller.signal);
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
          // Only parse the two formats accepted by the media upload endpoint.
          "-f",
          video.mime === "video/mp4" ? "mov" : "matroska",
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
      if (!file.size) throw new Error("Video thumbnail unavailable.");
      await publish(video.id, temporary, destination);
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
    get(video: Video): Promise<string> {
      if (stopping)
        return Promise.reject(new Error("Thumbnail service is stopping"));
      const existing = running.get(video.id);
      if (existing) return existing;
      const destination = join(directory, "thumbnails", `${video.id}.jpg`);
      const promise = (async () => {
        const cached = await stat(destination).catch(() => null);
        if (stopping) throw new Error("Thumbnail service is stopping");
        if (cached?.size) return destination;
        return new Promise<string>((resolve, reject) => {
          waiting.push({
            reject,
            run: () => {
              void generate(video, destination)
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
      running.set(video.id, promise);
      void promise
        .finally(() => {
          if (running.get(video.id) === promise) running.delete(video.id);
        })
        .catch(() => {});
      return promise;
    },
  };
}
