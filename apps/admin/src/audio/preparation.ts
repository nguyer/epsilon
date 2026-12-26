import { compressedKind, supportsNativeDecode } from "./native-decoder";
import { chunkGuardFrames } from "./chunk-playback";
import type { Resource } from "@church/music-model";
import { audioCache, audioBlock, audioBlockCount } from "./range-cache";
import { audioRange, openWav, wavBuffer } from "./wav";
export const isWav = (resource: Resource) =>
  /^audio\/(?:x-)?wav$/i.test(resource.mime) || /\.wav$/i.test(resource.name);
export function streamTiming(bytesPerSecond: number) {
  const chunk = Math.max(
    0.25,
    Math.min(
      2,
      Math.floor(((32 * 1024 * 1024) / Math.max(1, bytesPerSecond)) * 4) / 4,
    ),
  );
  return {
    chunk,
    window: Math.max(
      chunk * 3,
      Math.min(
        20,
        Math.floor((96 * 1024 * 1024) / Math.max(1, bytesPerSecond) / chunk) *
          chunk,
      ),
    ),
  };
}
/** Warm source bytes for the next song, without opening another audio context. */
export async function prepareAudioBeginning(
  resources: Resource[],
  signal: AbortSignal,
) {
  const native =
    resources.some(compressedKind) && (await supportsNativeDecode());
  const compressed = resources.filter(
    (resource) => !isWav(resource) && !(native && compressedKind(resource)),
  );
  if (native)
    for (const resource of resources.filter(compressedKind)) {
      const first = audioBlock(0, resource.bytes);
      await audioCache.range(
        resource,
        first.start,
        first.end,
        signal,
        "background",
      );
    }
  if (
    compressed.reduce((sum, resource) => sum + resource.bytes, 0) <=
    250 * 1024 * 1024
  ) {
    for (const resource of compressed)
      for (let index = 0; index < audioBlockCount(resource.bytes); index++) {
        const bounds = audioBlock(index, resource.bytes);
        await audioCache.range(
          resource,
          bounds.start,
          bounds.end,
          signal,
          "background",
        );
      }
  }
  const wavs = resources.filter(isWav),
    infos = [];
  for (const resource of wavs) {
    signal.throwIfAborted();
    infos.push({
      resource,
      info: await openWav(resource, signal, "background"),
    });
  }
  const timing = streamTiming(
    infos.reduce(
      (sum, { info }) => sum + info.sampleRate * info.channels * 4,
      0,
    ),
  );
  for (const { resource, info } of infos) {
    const last = Math.min(
      info.frames,
      Math.round(timing.window * info.sampleRate) +
        chunkGuardFrames(info.sampleRate),
    );
    if (last)
      await audioRange(
        resource,
        info.dataOffset,
        info.dataOffset + last * info.blockAlign - 1,
        signal,
        "background",
      );
  }
  // AudioBuffers can be shared between contexts; no second audio device/session
  // is opened while preparing the next song's decoded starting chunks.
  if (typeof AudioBuffer !== "undefined") {
    const factory = {
      createBuffer: (channels: number, length: number, sampleRate: number) =>
        new AudioBuffer({ numberOfChannels: channels, length, sampleRate }),
    };
    const until = Math.min(timing.window, Math.max(4, timing.chunk * 2));
    for (let start = 0; start < until; start += timing.chunk)
      for (const { resource, info } of infos) {
        signal.throwIfAborted();
        await wavBuffer(
          factory,
          resource,
          info,
          start,
          Math.min(info.duration, start + timing.chunk),
          signal,
          "background",
        );
      }
  }
}
