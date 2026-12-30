import { t as tr } from "../i18n";
import { chunkGuardFrames } from "./chunk-playback";
import { decodedAudio } from "./decoded-cache";
import { decodePcm } from "./pcm-decoder";
export { pcmSample } from "./pcm";
import { audioStorageId, audioCache, type AudioPriority } from "./range-cache";
import type { Resource } from "@church/music-model";
export type WavChunk = { buffer: AudioBuffer; offset: number };
export type WavInfo = {
  channels: number;
  sampleRate: number;
  bits: number;
  format: number;
  blockAlign: number;
  dataOffset: number;
  dataBytes: number;
  frames: number;
  duration: number;
};
const tag = (view: DataView, start: number) =>
  String.fromCharCode(
    ...Array.from({ length: 4 }, (_, i) => view.getUint8(start + i)),
  );
export async function audioRange(
  resource: Resource,
  start: number,
  end: number,
  signal: AbortSignal,
  priority: AudioPriority = "playback",
  cacheOnly = false,
) {
  return new DataView(
    await audioCache.range(resource, start, end, signal, priority, cacheOnly),
  );
}
export async function openWav(
  resource: Resource,
  signal: AbortSignal,
  priority: AudioPriority = "playback",
  cacheOnly = false,
): Promise<WavInfo> {
  if (resource.bytes < 44)
    throw new Error(tr("Invalid WAV: {v0}.", { v0: resource.name }));
  const header = await audioRange(
    resource,
    0,
    Math.min(resource.bytes, 64 * 1024) - 1,
    signal,
    priority,
    cacheOnly,
  );
  const read = (start: number, end: number) =>
    end < header.byteLength
      ? Promise.resolve(
          new DataView(
            header.buffer,
            header.byteOffset + start,
            end - start + 1,
          ),
        )
      : audioRange(resource, start, end, signal, priority, cacheOnly);
  if (!["RIFF", "RF64"].includes(tag(header, 0)) || tag(header, 8) !== "WAVE")
    throw new Error(
      tr("Unsupported WAV container: {v0}. Export PCM or floating-point WAV.", {
        v0: resource.name,
      }),
    );
  let offset = 12,
    format = 0,
    channels = 0,
    sampleRate = 0,
    bits = 0,
    blockAlign = 0,
    rf64Bytes = 0;
  for (let count = 0; offset + 8 <= resource.bytes && count < 1024; count++) {
    const chunk = await read(offset, offset + 7),
      name = tag(chunk, 0),
      size = chunk.getUint32(4, true);
    if (name === "fmt ") {
      if (size < 16 || size > 65536 || offset + 8 + size > resource.bytes)
        throw new Error(tr("Invalid WAV format: {v0}.", { v0: resource.name }));
      const fmt = await read(offset + 8, offset + 8 + Math.min(size, 40) - 1);
      format = fmt.getUint16(0, true);
      channels = fmt.getUint16(2, true);
      sampleRate = fmt.getUint32(4, true);
      blockAlign = fmt.getUint16(12, true);
      bits = fmt.getUint16(14, true);
      if (format === 65534) {
        if (size < 40 || fmt.getUint16(16, true) < 22)
          throw new Error(tr("Incomplete extensible WAV format."));
        const guid = Array.from({ length: 12 }, (_, i) =>
          fmt.getUint8(28 + i),
        ).join(",");
        if (guid !== "0,0,16,0,128,0,0,170,0,56,155,113")
          throw new Error(tr("Unsupported extensible WAV codec."));
        format = fmt.getUint32(24, true);
      }
    } else if (name === "ds64") {
      if (size < 28) throw new Error(tr("Invalid RF64 metadata."));
      const ds = await read(offset + 8, offset + 35);
      rf64Bytes = Number(ds.getBigUint64(8, true));
      if (!Number.isSafeInteger(rf64Bytes))
        throw new Error(tr("RF64 file is too large."));
    } else if (name === "data") {
      const dataBytes = size === 0xffffffff ? rf64Bytes : size;
      if (
        ![1, 3].includes(format) ||
        channels < 1 ||
        channels > 2 ||
        sampleRate < 8000 ||
        sampleRate > 192000 ||
        !(format === 1 ? [8, 16, 24, 32] : [32, 64]).includes(bits) ||
        blockAlign !== (channels * bits) / 8
      )
        throw new Error(
          tr(
            "Cannot stream {v0}. Use mono or stereo PCM (8/16/24/32-bit) or float WAV.",
            { v0: resource.name },
          ),
        );
      if (
        !dataBytes ||
        offset + 8 + dataBytes > resource.bytes ||
        dataBytes % blockAlign
      )
        throw new Error(tr("Truncated WAV data: {v0}.", { v0: resource.name }));
      const frames = dataBytes / blockAlign;
      return {
        format,
        channels,
        sampleRate,
        bits,
        blockAlign,
        dataOffset: offset + 8,
        dataBytes,
        frames,
        duration: frames / sampleRate,
      };
    }
    offset += 8 + size + (size % 2);
  }
  throw new Error(
    tr("No supported audio data found in {v0}.", { v0: resource.name }),
  );
}
export async function wavBuffer(
  context: Pick<AudioContext, "createBuffer">,
  resource: Resource,
  info: WavInfo,
  start: number,
  end: number,
  signal: AbortSignal,
  priority: AudioPriority = "playback",
  options?: { cacheOnly?: boolean; wrapStart?: boolean; wrapEnd?: boolean },
) {
  const first = Math.max(0, Math.round(start * info.sampleRate)),
    last = Math.min(info.frames, Math.round(end * info.sampleRate));
  if (last <= first) return null;
  // At a repeat the same circular samples feed both sides of the overlap.
  const guard = chunkGuardFrames(info.sampleRate);
  const readFirst = options?.wrapStart
    ? first - guard
    : Math.max(0, first - guard);
  const readLast = options?.wrapEnd
    ? last + guard
    : Math.min(info.frames, last + guard);
  const key = `${audioCache.namespace}:${audioStorageId(resource)}:${resource.bytes}:${info.sampleRate}:${info.channels}:${info.format}:${info.bits}:${info.dataOffset}:${readFirst}:${readLast}`;
  const offset = start - readFirst / info.sampleRate;
  const cached = decodedAudio.get(key);
  if (cached) {
    signal.throwIfAborted();
    return { buffer: cached, offset };
  }
  const buffer = context.createBuffer(
    info.channels,
    readLast - readFirst,
    info.sampleRate,
  );
  for (let cursor = readFirst; cursor < readLast;) {
    const source = ((cursor % info.frames) + info.frames) % info.frames;
    const count = Math.min(info.frames - source, readLast - cursor);
    const data = await audioRange(
      resource,
      info.dataOffset + source * info.blockAlign,
      info.dataOffset + (source + count) * info.blockAlign - 1,
      signal,
      priority,
      options?.cacheOnly,
    );
    signal.throwIfAborted();
    const channels = await decodePcm(data.buffer as ArrayBuffer, info, signal);
    signal.throwIfAborted();
    channels.forEach((samples, channel) =>
      buffer.getChannelData(channel).set(samples, cursor - readFirst),
    );
    cursor += count;
  }
  decodedAudio.put(key, buffer);
  return { buffer, offset };
}
