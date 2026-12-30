import type { Resource } from "@church/music-model";
import { platform, type AudioBridge, type DecodeCommand } from "../platform";
import { audioStorageId, audioCache, type AudioPriority } from "./range-cache";
import { encodeBytes } from "./native-stream";
import { decodedAudio } from "./decoded-cache";

export function compressedKind(r: Resource) {
  if (/\.mp3$/i.test(r.name) || /^audio\/(mpeg|mp3)$/i.test(r.mime))
    return "mp3";
  if (/\.m4a$/i.test(r.name) || /^audio\/(mp4|x-m4a|m4a)$/i.test(r.mime))
    return "m4a";
}
export async function supportsNativeDecode(bridge = platform.audio) {
  if (!bridge) return false;
  try {
    return (
      (await bridge.postMessage({
        action: "decode",
        session: "",
        operation: "supported",
      })) === true
    );
  } catch {
    return false;
  }
}

// The host only sees bytes from the current account's range cache. A read can
// ask for several pages, including the sample table at the end of an M4A.
export class NativeDecoder {
  private session?: string;
  private overlap?: { first: number; pcm: string };
  private closed = false;
  private serial: Promise<unknown> = Promise.resolve();
  sampleRate = 0;
  channels = 0;
  frames = 0;
  get duration() {
    return this.frames / this.sampleRate;
  }
  constructor(
    private resource: Resource,
    private cacheOnly: boolean,
    private bridge: AudioBridge = platform.audio!,
  ) {}
  private release() {
    const session = this.session;
    this.session = undefined;
    this.overlap = undefined;
    if (session)
      void this.bridge
        .postMessage({ action: "decode", operation: "close", session })
        .catch(() => {});
  }
  close() {
    this.closed = true;
    this.release();
  }
  private async exchange(
    request: DecodeCommand,
    signal: AbortSignal,
    priority: AudioPriority,
  ) {
    const session = request.session;
    for (;;) {
      signal.throwIfAborted();
      if (this.closed) throw new Error("Decoder closed");
      const value = await this.bridge.postMessage(request);
      signal.throwIfAborted();
      if (!value || typeof value !== "object" || !("start" in value))
        return value;
      const { start, size } = value as { start: number; size: number };
      if (
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(size) ||
        start < 0 ||
        size < 1 ||
        size > 65536 ||
        start + size > this.resource.bytes
      )
        throw new Error("Invalid decoder range");
      const bytes = await audioCache.range(
        this.resource,
        start,
        start + size - 1,
        signal,
        priority,
        this.cacheOnly,
      );
      request = {
        action: "decode",
        session,
        operation: "data",
        data: encodeBytes(new Uint8Array(bytes)),
      };
    }
  }
  async open(signal: AbortSignal, priority: AudioPriority) {
    const session = (this.session = crypto.randomUUID());
    try {
      const { sampleRate, channels, frames } = (await this.exchange(
        {
          action: "decode",
          session,
          operation: "open",
          bytes: this.resource.bytes,
          kind: compressedKind(this.resource)!,
        },
        signal,
        priority,
      )) as NativeDecoder;
      if (
        ![sampleRate, channels, frames].every(Number.isSafeInteger) ||
        sampleRate < 8000 ||
        sampleRate > 192000 ||
        channels < 1 ||
        channels > 2 ||
        frames <= 0
      )
        throw new Error("Invalid native audio format");
      Object.assign(this, { sampleRate, channels, frames });
    } catch (error) {
      this.release();
      throw error;
    }
  }
  read(
    context: Pick<AudioContext, "createBuffer">,
    start: number,
    end: number,
    signal: AbortSignal,
    priority: AudioPriority,
  ) {
    const job = this.serial.then(async () => {
      signal.throwIfAborted();
      // Keep both interpolation samples at each device-rate boundary. Carry
      // them into the next request so sequential packets never need a seek.
      const first = Math.floor(start * this.sampleRate);
      const boundary = Math.floor(end * this.sampleRate);
      const count = Math.min(this.frames, boundary + 2) - first;
      if (count <= 0) return null;
      const key = JSON.stringify([
        audioCache.namespace,
        "native",
        audioStorageId(this.resource),
        this.resource.bytes,
        first,
        count,
      ]);
      const offset = start - first / this.sampleRate;
      const cached = decodedAudio.get(key);
      if (cached) return { buffer: cached, offset };
      if (!this.session) await this.open(signal, priority);
      const stride = this.channels * 2;
      const prefix = this.overlap?.first === first ? this.overlap.pcm : "";
      const skip = prefix.length / stride;
      const encoded =
        count <= skip
          ? ""
          : await this.exchange(
              {
                action: "decode",
                session: this.session!,
                operation: "read",
                first: first + skip,
                count: count - skip,
              },
              signal,
              priority,
            );
      if (typeof encoded !== "string") throw new Error("Invalid decoder reply");
      const pcm = prefix.slice(0, count * stride) + atob(encoded);
      if (pcm.length !== count * this.channels * 2)
        throw new Error("Incomplete PCM block");
      this.overlap = {
        first: boundary,
        pcm: pcm.slice((boundary - first) * stride),
      };
      const buffer = context.createBuffer(
        this.channels,
        count,
        this.sampleRate,
      );
      for (let c = 0; c < this.channels; c++) {
        const data = buffer.getChannelData(c);
        for (let i = 0, j = c * 2; i < count; i++, j += this.channels * 2) {
          data[i] =
            (((pcm.charCodeAt(j) << 16) | (pcm.charCodeAt(j + 1) << 24)) >>
              16) /
            32768;
        }
      }
      decodedAudio.put(key, buffer);
      return { buffer, offset };
    });
    this.serial = job.catch(() => this.release());
    return job;
  }
}
