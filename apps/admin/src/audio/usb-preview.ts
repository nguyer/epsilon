import type { AudioBridge } from "../platform";
import type { RehearsalEngine } from "./engine";
import { routeAvailable } from "./routing";
import { wavBuffer } from "./wav";

// Only a short diagnostic window crosses the WebView bridge. Send one stem
// at a time and wait for the host to consume it before decoding the next.
export function encodeStem(
  buffer: Pick<AudioBuffer, "getChannelData" | "numberOfChannels" | "length">,
) {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) =>
    buffer.getChannelData(i),
  );
  const bytes = new Uint8Array(buffer.length * channels.length * 2);
  let cursor = 0;
  for (let frame = 0; frame < buffer.length; frame++) {
    for (const channel of channels) {
      const value = Math.max(
        -32768,
        Math.min(32767, Math.round(channel[frame] * 32768)),
      );
      bytes[cursor++] = value;
      bytes[cursor++] = value >> 8;
    }
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

export async function previewWavMix(
  bridge: AudioBridge,
  device: { id: string; channels: number; rate: number },
  player: RehearsalEngine,
  signal: AbortSignal,
) {
  const { rate, channels, id } = device;
  const { position, stems, cacheOnly } = player.previewSnapshot();
  const session = crypto.randomUUID();
  let start = true;
  for (const { resource, wav, route, gain } of stems) {
    signal.throwIfAborted();
    if (!wav || !route || !routeAvailable(route, channels))
      throw new Error("Invalid USB route");
    const context = new OfflineAudioContext(wav.channels, rate * 3, rate);
    const chunk = await wavBuffer(
      context,
      resource,
      wav,
      position,
      position + 3,
      signal,
      "playback",
      { cacheOnly },
    );
    if (!chunk) continue;
    const source = context.createBufferSource();
    source.buffer = chunk.buffer;
    source.connect(context.destination);
    source.start(0, Math.max(0, chunk.offset));
    const rendered = await context.startRendering();
    signal.throwIfAborted();
    await bridge.postMessage({
      action: "mix",
      start,
      session,
      device: id,
      rate,
      inputs: wav.channels,
      first: route.kind === "mono" ? route.channel : route.firstChannel,
      width: route.kind === "mono" ? 1 : 2,
      gain,
      pcm: encodeStem(rendered),
    });
    start = false;
  }
  signal.throwIfAborted();
  if (
    start ||
    player.playing ||
    player.buffering ||
    player.position !== position ||
    !player.duration
  )
    throw new Error("Preview unavailable");
  return bridge.postMessage({ action: "preview", session, device: id });
}
