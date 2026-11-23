import type { WavChunk } from "./wav";
// Adjacent sources play the same samples here. Linear complementary ramps keep
// unity gain; equal-power fades would boost this correlated signal at every join.
export const chunkOverlap = 0.004;
export const chunkGuardFrames = (sampleRate: number) =>
  Math.ceil(sampleRate * chunkOverlap) + 32;
export function connectWavChunk(
  context: Pick<AudioContext, "createBufferSource" | "createGain">,
  chunk: WavChunk,
  start: number,
  end: number,
  when: number,
  playbackOffset: number,
  trackDuration: number,
  destination: AudioNode,
) {
  const source = context.createBufferSource(),
    envelope = context.createGain();
  source.buffer = chunk.buffer;
  source.connect(envelope);
  envelope.connect(destination);
  // Start from the buffer's first sample rather than repeatedly seeking a new
  // resampler to an offset. Its guarded prefix runs silently before the blend.
  const readWhen = when - chunk.offset;
  const gain = envelope.gain;
  // Source starts may round to a render sample before the first automation event.
  // A silent default prevents that one sample leaking at full volume.
  gain.value = 0;
  gain.setValueAtTime(0, readWhen);
  if (start > playbackOffset) {
    gain.setValueAtTime(0, when - chunkOverlap);
    gain.linearRampToValueAtTime(1, when + chunkOverlap);
  } else gain.setValueAtTime(1, when);
  if (end < trackDuration) {
    const boundary = when + (end - start);
    gain.setValueAtTime(1, boundary - chunkOverlap);
    gain.linearRampToValueAtTime(0, boundary + chunkOverlap);
  }
  return { source, envelope, readWhen };
}
