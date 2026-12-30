import { checksum as storageChecksum } from "../offline/integrity";
import {
  largeVideo,
  videoWriter,
  releaseVideoFile,
} from "../platform/video-files";
// Transfer one bounded range at a time. Between ranges a newly live slide
// can jump ahead of a background download, even in the middle of a video.
import {
  blockSize,
  checksum,
  fingerprint,
  learned,
} from "./resource-fingerprint";
const chunk = 16384;
// Only completed transfers carry a storage checksum. A fingerprint match
// simply borrows the existing cache entry and must never republish it.
const completed = new WeakMap<Blob, number>();
export const transferChecksum = (blob: Blob) => completed.get(blob);
type Checkpoint = {
  sum?: number;
  size: number;
  type: string;
  offset: number;
  digest: string;
  blocks: Blob[];
  matched?: Blob;
  writer?: Awaited<ReturnType<typeof videoWriter>>;
};
export type Checkpoints = Map<string, Checkpoint>;
type Request = {
  url: string;
  resolve: (blob?: Blob) => void;
  failures: number;
  cached?: Blob;
};
type Header = {
  size: number;
  offset: number;
  type: string;
  digest: string;
  reuse?: boolean;
  match?: boolean;
};
type Source = { blob: Blob; offset: number; digest: string };
type Channel = {
  send: (data: string | Uint8Array<ArrayBuffer>) => void;
  wait: () => Promise<void>;
  read: (url: string) => Promise<Blob | undefined>;
  allowed: (url: string) => boolean;
  fail: () => void;
};
function validSize(n: number) {
  return Number.isSafeInteger(n) && n > 0;
}
function validOffset(n: number) {
  return Number.isSafeInteger(n) && n >= 0 && n % blockSize === 0;
}
export class PresentationTransfers {
  readonly activity = { received: 0, reused: 0, matched: 0 };
  checkpoints: Checkpoints = new Map();
  progress?: (url: string, fraction: number) => void;
  private queue: Request[] = [];
  private order?: Map<string, number>;
  private active?: Request;
  private receiving?: Header & { bytes: Uint8Array<ArrayBuffer>; used: number };
  private verifying = false;
  private candidate?: {
    bytes: Uint8Array<ArrayBuffer>;
    digest: string;
    offset: number;
  };
  private closed = false;
  private serving = false;
  private sources = new Map<string, Source>();
  private timer?: ReturnType<typeof setTimeout>;
  constructor(private channel: Channel) {}
  close() {
    this.closed = true;
    clearTimeout(this.timer);
    this.sources.clear();
    this.receiving = undefined;
    this.queue.splice(0).forEach((q) => q.resolve());
    this.progress = undefined;
  }
  private wanted(url: string) {
    return (
      !this.order || this.order.has(url) || url.startsWith("session-audio/")
    );
  }
  prioritize(urls: string[]) {
    this.order = new Map(urls.map((url, i) => [url, i]));
    for (const url of this.checkpoints.keys())
      if (!this.wanted(url)) this.drop(url);
    this.queue = this.queue.filter((q) => {
      if (q === this.active || this.wanted(q.url)) return true;
      q.resolve();
      return false;
    });
  }
  private drop(url: string) {
    void this.checkpoints.get(url)?.writer?.discard();
    this.checkpoints.delete(url);
  }
  request(url: string, cached?: Blob): Promise<Blob | undefined> {
    if (this.closed) return Promise.resolve(undefined);
    return new Promise((resolve) => {
      this.queue.push({ url, resolve, failures: 0, cached });
      this.next();
    });
  }
  private next() {
    if (this.closed || this.active || !this.queue.length) return;
    if (this.order)
      this.queue.sort(
        (a, b) =>
          (this.order!.get(a.url) ?? Infinity) -
          (this.order!.get(b.url) ?? Infinity),
      );
    const q = (this.active = this.queue[0]);
    const partial = this.checkpoints.get(q.url);
    this.timer = setTimeout(() => {
      if (!this.closed) this.channel.fail();
    }, 60000);
    void this.channel
      .wait()
      .then(async () => {
        const offset = partial?.offset ?? 0;
        this.candidate = undefined;
        // Compare only the next block so a newly live slide can preempt verification.
        if (q.cached && offset < q.cached.size) {
          try {
            const bytes = new Uint8Array(
              await q.cached.slice(offset, offset + blockSize).arrayBuffer(),
            );
            const digest = await checksum(partial?.digest ?? "", bytes);
            if (this.closed) return;
            this.candidate = { bytes, digest, offset };
          } catch {
            q.cached = undefined;
          }
        }
        if (!this.closed)
          this.channel.send(
            JSON.stringify({
              url: q.url,
              candidate: this.candidate?.digest,
              whole: offset === 0 ? fingerprint(q.cached) : undefined,
              cachedSize: q.cached?.size,
              offset: partial?.offset ?? 0,
              digest: partial?.digest ?? "",
              size: partial?.size,
              type: partial?.type,
            }),
          );
      })
      .catch(() => {
        if (!this.closed) this.channel.fail();
      });
  }
  async serve(data: unknown) {
    if (this.serving || typeof data !== "string" || data.length > 4096)
      throw Error();
    const { url, offset, digest, size, type, candidate, whole, cachedSize } =
      JSON.parse(data);
    if (
      typeof url !== "string" ||
      url.length > 2048 ||
      !validOffset(offset) ||
      typeof digest !== "string" ||
      digest.length > 44 ||
      (offset > 0 &&
        (digest.length !== 44 ||
          !validSize(size) ||
          offset >= size ||
          typeof type !== "string"))
    )
      throw Error();
    this.serving = true;
    try {
      if (!this.channel.allowed(url)) return this.channel.send("missing");
      let source = this.sources.get(url);
      if (!source) {
        const blob = await this.channel.read(url).catch(() => undefined);
        if (!blob || !validSize(blob.size) || !this.channel.allowed(url))
          return this.channel.send("missing");
        source = { blob, offset: 0, digest: "" };
      }
      const { blob } = source;
      if (
        offset === 0 &&
        typeof whole === "string" &&
        whole.length === 44 &&
        cachedSize === blob.size &&
        fingerprint(blob) === whole
      ) {
        this.sources.delete(url);
        return this.channel.send(
          JSON.stringify({
            match: true,
            offset: 0,
            digest: whole,
            size: blob.size,
            type: blob.type,
          }),
        );
      }
      const compatible =
        offset === 0 || (blob.size === size && blob.type === type);
      if (!compatible || offset >= blob.size || offset < source.offset) {
        source.offset = 0;
        source.digest = "";
      }
      // Only a reconnect or eviction requires reading an already sent prefix.
      while (compatible && source.offset < offset && offset < blob.size) {
        if (this.closed || !this.channel.allowed(url))
          return this.channel.send("missing");
        const bytes = new Uint8Array(
          await blob
            .slice(source.offset, source.offset + blockSize)
            .arrayBuffer(),
        );
        source.digest = await checksum(source.digest, bytes);
        source.offset += bytes.length;
      }
      if (source.digest !== digest || source.offset !== offset) {
        source.offset = 0;
        source.digest = "";
      }
      const bytes = new Uint8Array(
        await blob
          .slice(source.offset, source.offset + blockSize)
          .arrayBuffer(),
      );
      const hash = await checksum(source.digest, bytes);
      await this.channel.wait();
      if (!this.channel.allowed(url)) return this.channel.send("missing");
      const reuse = candidate === hash && offset === source.offset;
      this.channel.send(
        JSON.stringify({
          ...(reuse && { reuse }),
          size: blob.size,
          type: blob.type,
          offset: source.offset,
          digest: hash,
        }),
      );
      if (!reuse)
        for (let i = 0; i < bytes.length; i += chunk) {
          await this.channel.wait();
          this.channel.send(bytes.subarray(i, i + chunk));
        }
      source.digest = hash;
      source.offset += bytes.length;
      if (source.offset === blob.size) learned(blob, hash);
      this.sources.delete(url);
      if (!this.closed && source.offset < blob.size) {
        this.sources.set(url, source);
        if (this.sources.size > 3)
          this.sources.delete(this.sources.keys().next().value!);
      }
    } finally {
      this.serving = false;
    }
  }
  async receive(data: unknown) {
    const request = this.active;
    if (!request || this.verifying) throw Error();
    const { url } = request;
    if (!this.receiving) {
      if (data === "missing") {
        this.finish();
        return;
      }
      if (typeof data !== "string" || data.length > 512) throw Error();
      const h: Header = JSON.parse(data);
      const partial = this.checkpoints.get(url);
      if (
        !validSize(h.size) ||
        !validOffset(h.offset) ||
        h.offset >= h.size ||
        typeof h.type !== "string" ||
        typeof h.digest !== "string" ||
        h.digest.length !== 44 ||
        (h.offset !== 0 &&
          (!partial ||
            h.offset !== partial.offset ||
            h.size !== partial.size ||
            h.type !== partial.type))
      )
        throw Error();
      if (h.match) {
        const blob = request.cached;
        if (
          h.offset !== 0 ||
          partial ||
          !blob ||
          h.size !== blob.size ||
          fingerprint(blob) !== h.digest
        )
          throw Error();
        if (!this.wanted(url)) return this.finish();
        this.activity.reused += blob.size;
        this.activity.matched += blob.size;
        // A lease must never own or remove the backing cache file.
        const lease = blob.slice(0, blob.size, h.type);
        learned(lease, h.digest);
        return this.finish(lease);
      }
      if (h.reuse) {
        const c = this.candidate;
        if (
          !c ||
          h.digest !== c.digest ||
          h.offset !== c.offset ||
          c.bytes.length !== Math.min(blockSize, h.size - h.offset)
        )
          throw Error();
        return this.accept(request, h, c.bytes, c.digest);
      }
      this.receiving = {
        ...h,
        bytes: new Uint8Array(Math.min(blockSize, h.size - h.offset)),
        used: 0,
      };
      return;
    }
    const block = this.receiving;
    if (
      !(data instanceof ArrayBuffer) ||
      data.byteLength === 0 ||
      data.byteLength > chunk ||
      block.used + data.byteLength > block.bytes.length
    )
      throw Error();
    block.bytes.set(new Uint8Array(data), block.used);
    block.used += data.byteLength;
    if (block.used !== block.bytes.length) return;
    this.receiving = undefined;
    if (!this.wanted(url)) return this.finish();
    this.verifying = true;
    const hash = await checksum(
      block.offset ? this.checkpoints.get(url)!.digest : "",
      block.bytes,
    );
    this.verifying = false;
    await this.accept(request, block, block.bytes, hash);
  }
  private async accept(
    request: Request,
    block: Header,
    bytes: Uint8Array<ArrayBuffer>,
    hash: string,
  ) {
    const { url } = request;
    if (this.closed) return;
    if (!this.wanted(url)) return this.finish();
    const partial: Checkpoint =
      block.offset === 0
        ? {
            size: block.size,
            type: block.type,
            blocks: [],
            matched: request.cached,
            offset: 0,
            digest: "",
          }
        : this.checkpoints.get(url)!;
    if (hash !== block.digest) {
      if (++request.failures >= 3) {
        this.drop(url);
        return this.finish();
      }
      return this.continue();
    }
    if (!block.reuse || partial.matched !== request.cached)
      partial.matched = undefined;
    this.activity[block.reuse ? "reused" : "received"] += bytes.byteLength;
    if (block.offset === 0) this.drop(url);
    if (
      largeVideo(partial.size, partial.type) &&
      typeof globalThis.navigator?.storage?.getDirectory === "function"
    ) {
      try {
        partial.writer ??= await videoWriter(partial.type);
        await partial.writer.stream.write(bytes);
        if (this.closed || !this.wanted(url)) {
          await partial.writer.discard();
          this.checkpoints.delete(url);
          if (!this.closed) this.finish();
          return;
        }
      } catch {
        await partial.writer?.discard();
        this.checkpoints.delete(url);
        if (!this.closed) this.finish();
        return;
      }
    } else
      partial.blocks.push(
        block.reuse && request.cached
          ? request.cached.slice(block.offset, block.offset + bytes.length)
          : new Blob([bytes]),
      );
    // Received blocks and cache candidates are exact-sized buffers.
    if (!url.startsWith("session-audio/"))
      partial.sum = storageChecksum(bytes.buffer, partial.sum);
    partial.offset += bytes.length;
    partial.digest = hash;
    if (partial.offset === partial.size) {
      if (partial.matched?.size === partial.size)
        learned(partial.matched, hash);
      const blob = partial.writer
        ? await partial.writer.finish(partial.size).catch(async () => {
            await partial.writer?.discard();
            return undefined;
          })
        : new Blob(partial.blocks, { type: partial.type });
      this.checkpoints.delete(url);
      if (this.closed) {
        if (blob) releaseVideoFile(blob);
      } else {
        if (blob?.size === partial.size) {
          learned(blob, hash);
          if (partial.sum !== undefined) completed.set(blob, partial.sum);
        }
        this.finish(blob?.size === partial.size ? blob : undefined);
      }
    } else {
      this.checkpoints.set(url, partial);
      this.progress?.(url, partial.offset / partial.size);
      this.continue();
    }
  }
  private finish(blob?: Blob) {
    this.queue.shift()!.resolve(blob);
    this.continue();
  }
  private continue() {
    clearTimeout(this.timer);
    this.candidate = undefined;
    this.active = undefined;
    this.next();
  }
}
