import { NativeClock } from "./output-clock";
import { t as tr } from "../i18n";
import { platform, type AudioBridge } from "../platform";
import type { PadEnvelope } from "./pad-envelope";
import type { WavChunk } from "./wav";

// Keep the protocol in sync with apps/native-audio/src/stream.h.
enum Op {
  Probe,
  Create,
  Append,
  Mix,
  Start,
  Fade,
  Status,
  Remove,
}
type Device = {
  rate: number;
  outputs: number;
  device: number;
  nativePolling?: boolean;
};
export async function nativeDevice(
  bridge = platform.audio,
): Promise<Device | undefined> {
  if (!bridge) return;
  try {
    const result = await bridge.postMessage({
      action: "stream",
      op: Op.Probe,
      voice: 0,
      // Opt in to native-paced status replies on supporting iOS hosts.
      args: [1],
    });
    if (
      !Array.isArray(result) ||
      (result.length !== 3 && !(result.length === 4 && result[3] === 1)) ||
      !result.every(Number.isInteger)
    )
      return;
    const [rate, outputs, device] = result;
    if (rate >= 8000 && rate <= 192000 && outputs >= 1 && outputs <= 32)
      return {
        rate,
        outputs,
        device,
        ...(result.length === 4 ? { nativePolling: true } : {}),
      };
  } catch {
    /* Older wrappers support diagnostics only. */
  }
}

export type NativeBlock = {
  start: number;
  end: number;
  inputs: (WavChunk | undefined)[];
};

// Sample from an absolute frame clock so rounding never accumulates at WAV
// chunk joins. WAV chunks already include guard samples for interpolation.
export function encodeBlock(
  block: NativeBlock,
  start: number,
  rate: number,
  frames: number,
) {
  const stride = block.inputs.length * 2;
  const samples = new Int16Array(frames * stride);
  block.inputs.forEach((input, index) => {
    if (!input) return;
    const { buffer, offset } = input;
    const left = buffer.getChannelData(0);
    const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
    const first = (start - block.start + offset) * buffer.sampleRate;
    const step = buffer.sampleRate / rate;
    for (let i = 0, j = index * 2; i < frames; i++, j += stride) {
      const pos = Math.max(0, first + i * step);
      const k = Math.floor(pos);
      if (k >= left.length) continue;
      const next = Math.min(k + 1, left.length - 1);
      const f = pos - k;
      samples[j] = pcm(left[k] + (left[next] - left[k]) * f);
      samples[j + 1] = pcm(right[k] + (right[next] - right[k]) * f);
    }
  });
  return encodeBytes(new Uint8Array(samples.buffer));
}
export function encodeBytes(bytes: Uint8Array) {
  if ("toBase64" in bytes)
    return (bytes as Uint8Array & { toBase64: () => string }).toBase64();
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}
const pcm = (x: number) =>
  Math.max(-32768, Math.min(32767, Math.round(x * 32768)));
let nextVoice = 1;
type Options = {
  device: Device;
  count: number;
  offset: number;
  duration: number;
  loop: boolean;
  read: (start: number, signal: AbortSignal) => Promise<NativeBlock>;
  mix: () => number[];
  ended: (failed: boolean, reason?: string) => void;
};
function curve(envelope?: PadEnvelope) {
  if (!envelope) return [0, 1, 1];
  const { at, from, points } = envelope;
  return [
    points[points.length - 1].when - at,
    from,
    ...points.map((p) => p.value),
  ];
}

export class NativeVoice {
  private id = nextVoice++;
  private abort = new AbortController();
  private block?: NativeBlock;
  private timer?: ReturnType<typeof setInterval>;
  private frames = 0;
  private sourceFrames = 0;
  private clock: NativeClock;
  private played = 0;
  private peaks: number[] = [];
  private polling = false;
  private writing = false;
  private updating = false;
  private dirty = false;
  private active = false;
  private draining = false;
  private total: number;
  private rate: number;
  constructor(
    private options: Options,
    private bridge: AudioBridge = platform.audio!,
  ) {
    this.rate = options.device.rate;
    this.clock = new NativeClock(this.rate);
    this.total = options.loop
      ? Infinity
      : Math.round((options.duration - options.offset) * this.rate);
  }
  get position() {
    return this.options.offset + this.clock.sourceAt(this.played) / this.rate;
  }
  get timelinePosition() {
    return (
      this.options.offset + this.clock.estimate(performance.now(), this.frames)
    );
  }
  steer(error: number) {
    this.clock.steer(error, performance.now(), this.frames);
  }
  get buffered() {
    return this.options.offset + this.sourceFrames / this.rate;
  }
  peak(index: number) {
    return this.peaks[index + 1] ?? 0;
  }
  private async send(op: Op, args: number[] = [], pcm?: string) {
    this.abort.signal.throwIfAborted();
    try {
      return await this.bridge.postMessage({
        action: "stream",
        op,
        voice: this.id,
        args,
        ...(pcm ? { pcm } : {}),
        ...this.options.device,
      });
    } catch (error) {
      const { outputs, rate } = this.options.device;
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        tr("Native audio failed ({v0}, {v1} outputs, {v2} Hz): {v3}", {
          v0: Op[op],
          v1: outputs,
          v2: rate,
          v3: detail,
        }),
        { cause: error },
      );
    }
  }
  async start(envelope?: PadEnvelope, deadline?: number) {
    await this.send(Op.Create, [this.options.count]);
    await this.fill(0.4);
    await this.send(Op.Mix, this.options.mix());
    if (deadline !== undefined) {
      const wait = deadline - performance.now();
      if (wait > 0)
        await new Promise<void>((resolve) => setTimeout(resolve, wait));
    }
    await this.send(Op.Start, curve(envelope));
    this.clock.poll(0, performance.now());
    this.abort.signal.throwIfAborted();
    this.active = true;
    this.update();
    if (this.options.device.nativePolling) void this.poll();
    else this.timer = setInterval(() => void this.poll(), 50);
    void this.refill();
  }
  private async fill(seconds: number) {
    const limit = this.played + Math.round(seconds * this.rate);
    const { count, read, offset } = this.options;
    const maxPacket = Math.min(
      Math.ceil(this.rate / 5),
      Math.floor(65536 / count),
    );
    while (this.frames < limit && this.sourceFrames < this.total) {
      this.abort.signal.throwIfAborted();
      const start = offset + this.sourceFrames / this.rate;
      if (
        !this.block ||
        this.sourceFrames >= Math.round((this.block.end - offset) * this.rate)
      ) {
        this.block = await read(this.block?.end ?? offset, this.abort.signal);
      }
      const end = Math.round((this.block.end - offset) * this.rate);
      const remaining = Math.min(end, this.total) - this.sourceFrames;
      if (remaining <= 0) throw new Error("Invalid audio block");
      const { frames, advance, step } = this.clock.packet(
        this.frames,
        this.sourceFrames,
        Math.min(maxPacket, limit - this.frames),
        remaining,
      );
      if (frames <= 0 || this.block.inputs.length !== count)
        throw new Error("Invalid audio block");
      const data = encodeBlock(this.block, start, this.rate / step, frames);
      await this.send(
        Op.Append,
        [Number(this.sourceFrames + advance === this.total)],
        data,
      );
      this.frames += frames;
      this.sourceFrames += advance;
    }
  }
  private async refill() {
    if (
      this.writing ||
      this.sourceFrames === this.total ||
      this.frames - this.played > this.rate * 1.2
    )
      return;
    this.writing = true;
    try {
      await this.fill(1.8);
    } catch (error) {
      this.fail(error);
    } finally {
      this.writing = false;
    }
  }
  private async poll() {
    if (this.polling || this.draining) return;
    this.polling = true;
    try {
      const status = await this.send(Op.Status);
      if (!this.active) return;
      if (!Array.isArray(status) || status.length !== 4 + this.options.count)
        throw new Error("Invalid audio status");
      this.played = status[0];
      this.clock.poll(this.played, performance.now());
      this.peaks = status.slice(3);
      if (status[2] === 2) {
        // The last rendered block may still be in the device queue.
        this.draining = true;
        setTimeout(() => {
          if (this.active) this.options.ended(false);
        }, 100);
      } else if (status[2] !== 1) this.fail();
      else void this.refill();
    } catch (error) {
      this.fail(error);
    } finally {
      this.polling = false;
      if (this.active && !this.draining && this.options.device.nativePolling)
        void this.poll();
    }
  }
  update() {
    if (!this.active) return;
    this.dirty = true;
    if (this.updating) return;
    this.updating = true;
    queueMicrotask(async () => {
      try {
        while (this.dirty && this.active) {
          this.dirty = false;
          await this.send(Op.Mix, this.options.mix());
        }
      } catch (error) {
        this.fail(error);
      } finally {
        this.updating = false;
      }
    });
  }
  fade(envelope: PadEnvelope) {
    void this.send(Op.Fade, curve(envelope)).catch((error) => this.fail(error));
  }
  private fail(error?: unknown) {
    if (!this.abort.signal.aborted)
      this.options.ended(
        true,
        error instanceof Error ? error.message : undefined,
      );
  }
  stop() {
    if (this.abort.signal.aborted) return;
    this.active = false;
    clearInterval(this.timer);
    this.abort.abort();
    this.block = undefined;
    void this.bridge
      .postMessage({
        action: "stream",
        voice: this.id,
        op: Op.Remove,
        args: [],
      })
      .catch(() => {});
  }
}
