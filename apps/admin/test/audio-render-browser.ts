import { connectWavChunk } from "../src/audio/chunk-playback";
import { wavBuffer, type WavInfo } from "../src/audio/wav";
import { audioCache, setAudioCacheUser } from "../src/audio/range-cache";
import type { Resource } from "@church/music-model";
const nativeFetch = window.fetch.bind(window);
const files = new Map<string, Uint8Array>();
window.fetch = async (input, init) => {
  const url = String(input),
    file = files.get(url);
  if (!file) return nativeFetch(input, init);
  const match = /bytes=(\d+)-(\d+)/.exec(
    new Headers(init?.headers).get("Range") ?? "",
  );
  if (!match) throw new Error("Expected range read");
  const start = Number(match[1]),
    end = Number(match[2]);
  return new Response(file.slice(start, end + 1), {
    status: 206,
    headers: { "Content-Range": `bytes ${start}-${end}/${file.length}` },
  });
};
async function renderCase(
  sampleRate: number,
  outputRate: number,
  seek: number,
  chunkSeconds: number,
) {
  const seconds = 8,
    frames = sampleRate * seconds,
    samples = Float32Array.from(
      { length: frames },
      (_, i) => 0.3 + 0.25 * Math.sin((2 * Math.PI * 997 * i) / sampleRate),
    );
  const id = `render-${sampleRate}-${outputRate}-${seek}-${chunkSeconds}`;
  const bytes = new Uint8Array(samples.buffer.slice(0));
  files.set(`/api/resources/${id}`, bytes);
  const resource = {
    id,
    name: id + ".wav",
    bytes: bytes.length,
    kind: "stem",
    mime: "audio/wav",
  } as Resource;
  const info: WavInfo = {
    channels: 1,
    sampleRate,
    bits: 32,
    format: 3,
    blockAlign: 4,
    dataOffset: 0,
    dataBytes: bytes.length,
    frames,
    duration: seconds,
  };
  const length = Math.ceil((seconds + 0.2) * outputRate);
  const reference = new OfflineAudioContext(1, length, outputRate),
    chunked = new OfflineAudioContext(1, length, outputRate);
  const full = reference.createBuffer(1, frames, sampleRate);
  full.getChannelData(0).set(samples);
  const fullSource = reference.createBufferSource();
  fullSource.buffer = full;
  fullSource.connect(reference.destination);
  fullSource.start(0.1);
  for (let start = seek; start < seconds; start += chunkSeconds) {
    const end = Math.min(seconds, start + chunkSeconds),
      chunk = await wavBuffer(
        chunked,
        resource,
        info,
        start,
        end,
        new AbortController().signal,
      );
    if (!chunk) continue;
    const scheduled = connectWavChunk(
      chunked,
      chunk,
      start,
      end,
      0.1 + start,
      seek,
      seconds,
      chunked.destination,
    );
    scheduled.source.start(scheduled.readWhen);
  }
  const [a, b] = await Promise.all([
    reference.startRendering(),
    chunked.startRendering(),
  ]);
  const expected = a.getChannelData(0),
    actual = b.getChannelData(0);
  let joinError = 0,
    insideError = 0,
    joinAt = 0,
    joinActual = 0,
    joinExpected = 0;
  for (
    let n = Math.ceil((0.15 + seek) * outputRate);
    n < Math.floor((seconds + 0.05) * outputRate);
    n++
  ) {
    const time = n / outputRate - 0.1 - seek,
      phase = time % chunkSeconds;
    const error = Math.abs(expected[n] - actual[n]);
    if (phase < 0.01 || phase > chunkSeconds - 0.01) {
      if (error > joinError) {
        joinError = error;
        joinAt = n / outputRate;
        joinActual = actual[n];
        joinExpected = expected[n];
      }
    } else insideError = Math.max(insideError, error);
  }
  return {
    sampleRate,
    outputRate,
    seek,
    chunkSeconds,
    joinError,
    insideError,
    joinAt,
    joinActual,
    joinExpected,
  };
}
document.querySelector<HTMLButtonElement>("#run")!.onclick = async () => {
  const button = document.querySelector<HTMLButtonElement>("#run")!;
  button.disabled = true;
  const result = document.querySelector("#result")!;
  result.textContent = "Rendering…";
  setAudioCacheUser("browser-render-test-" + Date.now());
  try {
    const results = [];
    for (const [sampleRate, outputRate, seek, chunk] of [
      [44100, 48000, 0, 2],
      [48000, 44100, 0, 2],
      [44100, 48000, 0.1234567, 0.25],
      [11025, 48000, 0, 0.25],
      [48000, 48000, 0.1234567, 0.25],
      [96000, 48000, 0, 2],
      [48000, 96000, 0, 2],
    ])
      results.push(await renderCase(sampleRate, outputRate, seek, chunk));
    const passed = results.every(
      (row) => row.joinError < 0.00001 && row.insideError < 0.00001,
    );
    result.textContent =
      (passed ? "PASS" : "FAIL") + "\n" + JSON.stringify(results, null, 2);
  } catch (error) {
    result.textContent = String(error);
  } finally {
    await audioCache.clear().catch(() => {});
    files.clear();
    button.disabled = false;
  }
};
