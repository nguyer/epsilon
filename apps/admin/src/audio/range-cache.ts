import { t as tr } from "../i18n";
import { decodedAudio } from "./decoded-cache";
import type { Resource } from "@church/music-model";
import {
  DeviceAudioStore,
  type AudioStore,
  type SavedAudio,
} from "./device-store";
export type AudioPriority = "playback" | "background";
const headerBytes = 64 * 1024,
  blockBytes = 1024 * 1024,
  downloadBatchBlocks = 8;
export function audioBlock(index: number, bytes: number) {
  const start = index === 0 ? 0 : headerBytes + (index - 1) * blockBytes;
  return {
    start,
    end: Math.min(
      bytes - 1,
      start + (index === 0 ? headerBytes : blockBytes) - 1,
    ),
  };
}
export const audioBlockIndex = (position: number) =>
  position < headerBytes
    ? 0
    : 1 + Math.floor((position - headerBytes) / blockBytes);
export const audioBlockCount = (bytes: number) =>
  bytes > 0 ? audioBlockIndex(bytes - 1) + 1 : 0;
type Download = (
  resource: Resource,
  start: number,
  end: number,
  signal: AbortSignal,
  priority: AudioPriority,
) => Promise<ArrayBuffer>;
async function download(
  resource: Resource,
  start: number,
  end: number,
  signal: AbortSignal,
  priority: AudioPriority,
) {
  const response = await fetch(`/api/resources/${resource.id}`, {
    signal,
    cache: "no-store",
    headers: { Range: `bytes=${start}-${end}` },
    priority: priority === "background" ? "low" : "high",
  });
  if (
    response.status !== 206 ||
    response.headers.get("content-range") !==
      `bytes ${start}-${end}/${resource.bytes}`
  ) {
    await response.body?.cancel();
    throw new Error(
      tr(
        "Cannot stream {v0}: the server did not return the requested audio range.",
        { v0: resource.name },
      ),
    );
  }
  const data = await response.arrayBuffer();
  if (data.byteLength !== end - start + 1)
    throw new Error(
      tr("Incomplete audio range for {v0}.", { v0: resource.name }),
    );
  return data;
}
type Job = { priority: AudioPriority; run: () => void; signal: AbortSignal };
class NetworkQueue {
  private active = 0;
  private background = 0;
  private jobs: Job[] = [];
  run<T>(priority: AudioPriority, signal: AbortSignal, work: () => Promise<T>) {
    return new Promise<T>((resolve, reject) => {
      const job: Job = {
        priority,
        signal,
        run: () => {
          signal.removeEventListener("abort", cancel);
          if (signal.aborted) {
            reject(signal.reason);
            this.pump();
            return;
          }
          this.active++;
          const runningPriority = job.priority;
          if (runningPriority === "background") this.background++;
          void work()
            .then(resolve, reject)
            .finally(() => {
              this.active--;
              if (runningPriority === "background") this.background--;
              this.pump();
            });
        },
      };
      const cancel = () => {
        const index = this.jobs.indexOf(job);
        if (index >= 0) {
          this.jobs.splice(index, 1);
          reject(signal.reason);
        }
      };
      if (signal.aborted) {
        reject(signal.reason);
        return;
      }
      signal.addEventListener("abort", cancel, { once: true });
      this.jobs.push(job);
      this.pump();
    });
  }
  promote(signal: AbortSignal) {
    const job = this.jobs.find((job) => job.signal === signal);
    if (job) {
      job.priority = "playback";
      this.pump();
    }
  }
  private pump() {
    while (this.active < 4) {
      let index = this.jobs.findIndex((job) => job.priority === "playback");
      if (index < 0) {
        if (this.active || this.background) return;
        index = this.jobs.findIndex((job) => job.priority === "background");
      }
      if (index < 0) return;
      this.jobs.splice(index, 1)[0].run();
    }
  }
}
type Pending = {
  controller: AbortController;
  promise: Promise<ArrayBuffer>;
  users: number;
};
export class AudioRangeCache {
  readonly changes = new EventTarget();
  private user = "";
  private epoch = 0;
  private memory = new Map<string, ArrayBuffer>();
  private memoryBytes = 0;
  private pending = new Map<string, Pending>();
  private queue = new NetworkQueue();
  storageWarning = "";
  constructor(
    private store: AudioStore = new DeviceAudioStore(),
    private fetcher: Download = download,
    private memoryLimit = 32 * 1024 * 1024,
  ) {}
  get namespace() {
    return `${this.user}:${this.epoch}`;
  }
  setUser(user: string | null) {
    if (this.user === (user ?? "")) return;
    this.user = user ?? "";
    this.epoch++;
    decodedAudio.clear();
    this.memory.clear();
    this.memoryBytes = 0;
    this.storageWarning = "";
  }
  private file(resource: Resource, user = this.user): SavedAudio {
    return {
      key: `${user}:${resource.id}:${resource.bytes}`,
      user,
      id: resource.id,
      name: resource.name,
      bytes: resource.bytes,
      blocks: audioBlockCount(resource.bytes),
      savedBlocks: 0,
      savedBytes: 0,
    };
  }
  private remember(key: string, data: ArrayBuffer) {
    const old = this.memory.get(key);
    if (old) this.memoryBytes -= old.byteLength;
    this.memory.delete(key);
    this.memory.set(key, data);
    this.memoryBytes += data.byteLength;
    while (this.memoryBytes > this.memoryLimit && this.memory.size) {
      const first = this.memory.keys().next().value!;
      this.memoryBytes -= this.memory.get(first)!.byteLength;
      this.memory.delete(first);
    }
  }
  private async block(
    resource: Resource,
    index: number,
    signal: AbortSignal,
    priority: AudioPriority,
  ) {
    signal.throwIfAborted();
    const user = this.user,
      epoch = this.epoch,
      file = this.file(resource, user),
      key = `${file.key}:${index}`,
      bounds = audioBlock(index, resource.bytes);
    const memory = user ? this.memory.get(key) : undefined;
    if (memory) {
      this.remember(key, memory);
      return memory;
    }
    let entry = this.pending.get(key);
    if (!entry) {
      const controller = new AbortController();
      const promise = (async () => {
        const stored = user ? await this.store.get(key) : null;
        const data =
          stored?.byteLength === bounds.end - bounds.start + 1
            ? stored
            : await this.queue.run(priority, controller.signal, () =>
                this.fetcher(
                  resource,
                  bounds.start,
                  bounds.end,
                  controller.signal,
                  priority,
                ),
              );
        controller.signal.throwIfAborted();
        if (user && epoch === this.epoch) {
          this.remember(key, data);
          if (
            !stored &&
            !(await this.store.put({ key, file: file.key, data }, file))
          )
            this.storageWarning = tr(
              "Device storage is full or unavailable. Audio can still stream.",
            );
        }
        return data;
      })();
      entry = { controller, promise, users: 0 };
      this.pending.set(key, entry);
      const own = entry;
      void promise
        .finally(() => {
          if (this.pending.get(key) === own) this.pending.delete(key);
        })
        .catch(() => {});
    }
    const current = entry;
    if (priority === "playback") this.queue.promote(current.controller.signal);
    current.users++;
    const data = await new Promise<ArrayBuffer>((resolve, reject) => {
      let done = false;
      const finish = (error: unknown, value?: ArrayBuffer) => {
        if (done) return;
        done = true;
        signal.removeEventListener("abort", abort);
        current.users--;
        if (current.users === 0 && error) current.controller.abort();
        if (error) reject(error);
        else resolve(value!);
      };
      const abort = () =>
        finish(signal.reason ?? new DOMException("Aborted", "AbortError"));
      signal.addEventListener("abort", abort, { once: true });
      current.promise.then(
        (value) => finish(null, value),
        (error) => finish(error),
      );
      if (signal.aborted) abort();
    });
    signal.throwIfAborted();
    return data;
  }
  private async offlineBlock(
    resource: Resource,
    index: number,
    signal: AbortSignal,
  ) {
    const key = this.file(resource).key + ":" + index;
    const epoch = this.epoch;
    const data = this.user
      ? (this.memory.get(key) ?? (await this.store.get(key)))
      : undefined;
    signal.throwIfAborted();
    if (epoch !== this.epoch)
      throw new DOMException("Audio cache changed", "AbortError");
    const { start, end } = audioBlock(index, resource.bytes);
    if (data?.byteLength !== end - start + 1)
      throw new Error(tr("This audio file is not saved on this device."));
    return data;
  }
  async range(
    resource: Resource,
    start: number,
    end: number,
    signal: AbortSignal,
    priority: AudioPriority = "playback",
    cacheOnly = false,
  ) {
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 0 ||
      end < start ||
      end >= resource.bytes
    )
      throw new Error(tr("Invalid audio byte range."));
    const output = new Uint8Array(end - start + 1);
    for (
      let index = audioBlockIndex(start);
      index <= audioBlockIndex(end);
      index++
    ) {
      const bounds = audioBlock(index, resource.bytes),
        data = cacheOnly
          ? await this.offlineBlock(resource, index, signal)
          : await this.block(resource, index, signal, priority);
      const first = Math.max(start, bounds.start),
        last = Math.min(end, bounds.end);
      output.set(
        new Uint8Array(data, first - bounds.start, last - first + 1),
        first - start,
      );
    }
    return output.buffer;
  }
  async save(
    resources: Resource[],
    signal: AbortSignal,
    progress: (done: number, total: number, name: string) => void,
  ) {
    if (!this.user)
      throw new Error(tr("Sign in before saving audio on this device."));
    const epoch = this.epoch;
    const check = () => {
      signal.throwIfAborted();
      if (epoch !== this.epoch)
        throw new DOMException("Audio cache changed", "AbortError");
    };
    const unique = [...new Map(resources.map((r) => [r.id, r])).values()],
      total = unique.reduce((sum, r) => sum + r.bytes, 0);
    let done = 0;
    const saved = new Map(
      (await this.store.files(this.user)).map((file) => [file.key, file]),
    );
    for (const resource of unique) {
      check();
      const file = this.file(resource);
      const existing = saved.get(file.key);
      if (
        existing?.savedBlocks === file.blocks &&
        existing.savedBytes === file.bytes
      ) {
        done += resource.bytes;
        progress(done, total, resource.name);
      } else {
        const stored = await this.store
          .blockKeys(file.key)
          .catch(() => new Set<string>());
        const key = (index: number) => file.key + ":" + index;
        for (let index = 0; index < file.blocks;) {
          check();
          const { start, end } = audioBlock(index, resource.bytes);
          if (stored.has(key(index))) {
            done += end - start + 1;
            index++;
            continue;
          }
          const first = index++;
          while (
            index < file.blocks &&
            index - first < downloadBatchBlocks &&
            !stored.has(key(index))
          )
            index++;
          const last = audioBlock(index - 1, resource.bytes).end;
          const data = await this.queue.run("background", signal, () =>
            this.fetcher(resource, start, last, signal, "background"),
          );
          check();
          if (data.byteLength !== last - start + 1)
            throw new Error(
              tr("Incomplete audio range for {v0}.", { v0: resource.name }),
            );
          const batch = Array.from({ length: index - first }, (_, offset) => {
            const blockIndex = first + offset;
            const bounds = audioBlock(blockIndex, resource.bytes);
            return {
              key: key(blockIndex),
              file: file.key,
              data: data.slice(bounds.start - start, bounds.end - start + 1),
            };
          });
          if (!(await this.store.putBatch(batch, file)))
            throw new Error(
              tr(
                "Device storage is full or unavailable. Audio can still stream.",
              ),
            );
          done += data.byteLength;
          progress(done, total, resource.name);
        }
        progress(done, total, resource.name);
      }
      check();
      if (!(await this.store.markDownloaded(file.key)))
        throw new Error(
          tr("Device storage is full or unavailable. Audio can still stream."),
        );
    }
    this.changes.dispatchEvent(new Event("change"));
  }
  async status() {
    const files = await this.store.files(this.user);
    return {
      bytes: files.reduce((sum, file) => sum + file.savedBytes, 0),
      files,
    };
  }
  async clear(resources?: readonly Resource[]) {
    const user = this.user;
    this.epoch++;
    decodedAudio.clear();
    this.memory.clear();
    this.memoryBytes = 0;
    await this.store.clear(
      user,
      resources?.map((resource) => resource.id),
    );
    this.changes.dispatchEvent(new Event("change"));
    this.storageWarning = "";
  }
}
export const audioCache = new AudioRangeCache();
export const setAudioCacheUser = (user: string | null) =>
  audioCache.setUser(user);
