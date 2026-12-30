import { ensureSpace } from "../offline/capacity";
import { nativeFiles } from "../platform/files";
import { NativeAudioStore } from "./native-store";
import { t as tr } from "../i18n";
import { decodedAudio } from "./decoded-cache";
import { indexSong, type AudioGroup } from "./groups";
import type { Resource, Song } from "@church/music-model";
import {
  DeviceAudioStore,
  type AudioStore,
  type SavedAudio,
} from "./device-store";
export type AudioPriority = "playback" | "background" | "download";
export type AudioDownloadTiming = {
  receivedBytes: number;
  transferMs: number;
  storageMs: number;
  queueMs: number;
};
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
// The mixer uses the original resource UUID. Only storage and decoded sample
// caches distinguish peer-supplied bytes from server downloads.
const sharedAudio = Symbol("sharedAudio");
export function markSharedAudio(file: Resource) {
  Object.assign(file, { [sharedAudio]: true });
}
export function audioStorageId(
  file: Pick<Resource, "id"> & { [sharedAudio]?: boolean },
) {
  return file[sharedAudio] ? "session:" + file.id : file.id;
}
export { download as downloadAudioRange };
async function download(
  resource: Resource,
  start: number,
  end: number,
  signal: AbortSignal,
  priority: AudioPriority,
) {
  if (audioStorageId(resource) !== resource.id)
    throw new Error("Missing shared audio");
  const url = resource.id.startsWith("media:")
    ? `/api/media/assets/${encodeURIComponent(resource.id.slice(6))}/content`
    : `/api/resources/${resource.id}`;
  const response = await fetch(url, {
    signal,
    cache: "no-store",
    headers: { Range: `bytes=${start}-${end}` },
    priority:
      priority === "playback"
        ? "high"
        : priority === "download"
          ? "auto"
          : "low",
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
          if (runningPriority !== "playback") this.background++;
          void work()
            .then(resolve, reject)
            .finally(() => {
              this.active--;
              if (runningPriority !== "playback") this.background--;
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
        if (this.active > this.background || this.background >= 2) return;
        index = this.jobs.findIndex((job) => job.priority === "download");
        if (index < 0 && !this.background)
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
  private groups = new Map<string, AudioGroup>();
  registerSong(user: string, song: Song) {
    if (this.user === user) indexSong(this.groups, song);
  }
  async rememberGroups(user: string, groups: Map<string, AudioGroup>) {
    if (user !== this.user) return;
    for (const [id, group] of groups) this.groups.set(id, group);
    await this.store.rememberGroups?.(user, groups);
  }
  private epoch = 0;
  private memory = new Map<string, ArrayBuffer>();
  private memoryBytes = 0;
  private pending = new Map<string, Pending>();
  private queue = new NetworkQueue();
  storageWarning = "";
  constructor(
    private store: AudioStore = nativeFiles
      ? new NativeAudioStore()
      : new DeviceAudioStore(),
    private fetcher: Download = download,
    private memoryLimit = 32 * 1024 * 1024,
  ) {}
  get namespace() {
    return `${this.user}:${this.epoch}`;
  }
  setUser(user: string | null) {
    if (this.user === (user ?? "")) return;
    this.user = user ?? "";
    this.groups.clear();
    this.epoch++;
    decodedAudio.clear();
    this.memory.clear();
    this.memoryBytes = 0;
    this.storageWarning = "";
  }
  private file(resource: Resource, user = this.user): SavedAudio {
    return {
      key: `${user}:${audioStorageId(resource)}:${resource.bytes}`,
      user,
      id: audioStorageId(resource),
      group: this.groups.get(audioStorageId(resource)),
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
        const stored = user
          ? await this.store.get(key).catch(() => null)
          : null;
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
    if (resource.local) {
      signal.throwIfAborted();
      try {
        return await (
          await (
            await import("../offline/transfers")
          ).localBytes(resource.id, start, end + 1, resource.mime)
        ).arrayBuffer();
      } catch (e) {
        if (cacheOnly) throw e;
      }
    }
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
  // Bypass the playback memory cache. Repair only failed byte ranges and
  // never discard the other blocks (or the explicit download flag).
  async verify(
    resources: Resource[],
    signal: AbortSignal,
    repair = false,
    progress?: (v: number) => void,
  ) {
    const user = this.user,
      epoch = this.epoch;
    const saved = new Map(
      (await this.store.files(user))
        .filter((f) => f.downloaded !== false)
        .map((f) => [f.key, f]),
    );
    const unique = [
      ...new Map(resources.map((r) => [r.id, r])).values(),
    ].filter((r) => saved.has(this.file(r).key));
    const issues: string[] = [];
    let done = 0;
    const total = unique.reduce((n, r) => n + r.bytes, 0);
    for (const resource of unique) {
      const file = this.file(resource, user);
      const check = () => {
        signal.throwIfAborted();
        if (epoch !== this.epoch)
          throw new DOMException("Cancelled", "AbortError");
      };
      for (let i = 0; i < file.blocks; i++) {
        check();
        const key = file.key + ":" + i;
        const { start, end } = audioBlock(i, file.bytes);
        const data = await this.store.get(key).catch(() => null);
        check();
        if (data?.byteLength !== end - start + 1) {
          if (!repair) {
            issues.push(resource.name);
            break;
          }
          try {
            const fresh = await this.queue.run("background", signal, () =>
              this.fetcher(resource, start, end, signal, "background"),
            );
            check();
            if (
              fresh.byteLength !== end - start + 1 ||
              !(await this.store.put(
                { key, file: file.key, data: fresh },
                file,
              ))
            )
              throw new Error();
            check();
            this.remember(key, fresh);
          } catch {
            check();
            issues.push(resource.name);
            break;
          }
        }
        done += end - start + 1;
        progress?.(done / total);
      }
    }
    return issues;
  }
  async save(
    resources: Resource[],
    signal: AbortSignal,
    progress: (done: number, total: number, name: string) => void,
    reportTiming?: (timing: AudioDownloadTiming) => void,
    automatic = false,
    source: Download = this.fetcher,
  ) {
    if (!this.user)
      throw new Error(tr("Sign in before saving audio on this device."));
    const epoch = this.epoch;
    const check = () => {
      signal.throwIfAborted();
      if (epoch !== this.epoch)
        throw new DOMException("Audio cache changed", "AbortError");
    };
    const timing: AudioDownloadTiming = {
      receivedBytes: 0,
      transferMs: 0,
      storageMs: 0,
      queueMs: 0,
    };
    type Phase = "transferMs" | "storageMs" | "queueMs";
    const phases: Phase[] = ["transferMs", "storageMs", "queueMs"];
    const periods = new Map(
      phases.map((phase) => [phase, { active: 0, start: 0 }]),
    );
    function begin(phase: Phase) {
      const period = periods.get(phase)!;
      if (period.active++ === 0) period.start = performance.now();
      let stopped = false;
      return () => {
        if (stopped) return;
        stopped = true;
        if (--period.active === 0)
          timing[phase] += performance.now() - period.start;
      };
    }
    function report() {
      if (!reportTiming) return;
      const snapshot = { ...timing };
      const now = performance.now();
      for (const phase of phases) {
        const period = periods.get(phase)!;
        if (period.active) snapshot[phase] += now - period.start;
      }
      reportTiming(snapshot);
    }
    async function measure<T>(phase: Phase, work: () => Promise<T>) {
      const stop = begin(phase);
      try {
        return await work();
      } finally {
        stop();
      }
    }
    const unique = [...new Map(resources.map((r) => [r.id, r])).values()],
      total = unique.reduce((sum, r) => sum + r.bytes, 0);
    let done = 0;
    const diskFiles = await measure("storageMs", () =>
      this.store.files(this.user),
    );
    const saved = new Map(diskFiles.map((file) => [file.key, file]));
    await ensureSpace(
      this.user,
      unique.reduce(
        (n, r) =>
          n +
          Math.max(0, r.bytes - (saved.get(this.file(r).key)?.savedBytes ?? 0)),
        0,
      ),
    );
    check();
    const download = new AbortController();
    const downloadSignal = AbortSignal.any([signal, download.signal]);
    let writing: Promise<void> | undefined;
    try {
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
          const stored = await measure("storageMs", () =>
            this.store.blockKeys(file.key),
          ).catch(() => new Set<string>());
          const key = (index: number) => file.key + ":" + index;
          let index = 0;
          const fetchNext = () => {
            check();
            while (index < file.blocks && stored.has(key(index))) {
              const { start, end } = audioBlock(index++, resource.bytes);
              done += end - start + 1;
            }
            if (index >= file.blocks) return;
            const first = index++;
            while (
              index < file.blocks &&
              index - first < downloadBatchBlocks &&
              !stored.has(key(index))
            )
              index++;
            const count = index - first;
            const { start } = audioBlock(first, resource.bytes);
            const { end } = audioBlock(index - 1, resource.bytes);
            const dequeue = begin("queueMs");
            const result = this.queue
              .run("download", downloadSignal, async () => {
                dequeue();
                const data = await measure("transferMs", () =>
                  source(resource, start, end, downloadSignal, "download"),
                );
                if (data.byteLength !== end - start + 1)
                  throw new Error(
                    tr("Incomplete audio range for {v0}.", {
                      v0: resource.name,
                    }),
                  );
                timing.receivedBytes += data.byteLength;
                report();
                return data;
              })
              .then(
                (data) => ({ data }) as const,
                (error: unknown) => {
                  dequeue();
                  return { error } as const;
                },
              );
            return { first, count, start, result };
          };
          // At most two range requests and one storage write can be in flight.
          for (let current = fetchNext(); current;) {
            const next = fetchNext();
            const [result] = await Promise.all([current.result, writing]);
            check();
            if ("error" in result) throw result.error;
            const { data } = result;
            const { first, count, start } = current;
            const batch = Array.from({ length: count }, (_, offset) => {
              const blockIndex = first + offset;
              const bounds = audioBlock(blockIndex, resource.bytes);
              return {
                key: key(blockIndex),
                file: file.key,
                data: data.slice(bounds.start - start, bounds.end - start + 1),
              };
            });
            writing = measure("storageMs", () =>
              this.store.putBatch(batch, file),
            ).then((written) => {
              if (!written)
                throw new Error(
                  tr(
                    "Device storage is full or unavailable. Audio can still stream.",
                  ),
                );
              done += data.byteLength;
              progress(done, total, resource.name);
              report();
            });
            current = next;
          }
          await writing;
          writing = undefined;
          progress(done, total, resource.name);
        }
        check();
        if (
          !(await measure("storageMs", () =>
            this.store.markDownloaded(file.key, automatic),
          ))
        )
          throw new Error(
            tr(
              "Device storage is full or unavailable. Audio can still stream.",
            ),
          );
      }
    } finally {
      download.abort();
      await writing?.catch(() => {});
      report();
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
  async expireAutomatic(user: string, ids: string[], before: number) {
    if (user !== this.user || !ids.length) return;
    await this.store.clear(user, ids, before);
    this.changes.dispatchEvent(new Event("change"));
  }
  async clear(resources?: readonly Pick<Resource, "id">[]) {
    const user = this.user;
    this.epoch++;
    decodedAudio.clear();
    this.memory.clear();
    this.memoryBytes = 0;
    await this.store.clear(user, resources?.map(audioStorageId));
    this.changes.dispatchEvent(new Event("change"));
    this.storageWarning = "";
  }
}
export const audioCache = new AudioRangeCache();
export const setAudioCacheUser = (user: string | null) =>
  audioCache.setUser(user);
