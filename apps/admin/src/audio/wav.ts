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
/** A response must be a real, exact byte range; never silently download a whole stem. */
export async function audioRange(
  resource: Resource,
  start: number,
  end: number,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const response = await fetch(`/api/resources/${resource.id}`, {
    signal,
    cache: "no-store",
    headers: { Range: `bytes=${start}-${end}` },
  });
  const expected = `bytes ${start}-${end}/${resource.bytes}`;
  if (
    response.status !== 206 ||
    response.headers.get("content-range") !== expected
  ) {
    await response.body?.cancel();
    throw new Error(
      `Cannot stream ${resource.name}: the server did not return the requested audio range.`,
    );
  }
  const data = await response.arrayBuffer();
  if (data.byteLength !== end - start + 1)
    throw new Error(`Incomplete audio range for ${resource.name}.`);
  return new DataView(data);
}
export async function openWav(
  resource: Resource,
  signal: AbortSignal,
): Promise<WavInfo> {
  if (resource.bytes < 44) throw new Error(`Invalid WAV: ${resource.name}.`);
  const header = await audioRange(resource, 0, 11, signal);
  if (!["RIFF", "RF64"].includes(tag(header, 0)) || tag(header, 8) !== "WAVE")
    throw new Error(
      `Unsupported WAV container: ${resource.name}. Export PCM or floating-point WAV.`,
    );
  let offset = 12,
    format = 0,
    channels = 0,
    sampleRate = 0,
    bits = 0,
    blockAlign = 0,
    rf64Bytes = 0;
  for (let count = 0; offset + 8 <= resource.bytes && count < 1024; count++) {
    const chunk = await audioRange(resource, offset, offset + 7, signal),
      name = tag(chunk, 0),
      size = chunk.getUint32(4, true);
    if (name === "fmt ") {
      if (size < 16 || size > 65536 || offset + 8 + size > resource.bytes)
        throw new Error(`Invalid WAV format: ${resource.name}.`);
      const fmt = await audioRange(
        resource,
        offset + 8,
        offset + 8 + Math.min(size, 40) - 1,
        signal,
      );
      format = fmt.getUint16(0, true);
      channels = fmt.getUint16(2, true);
      sampleRate = fmt.getUint32(4, true);
      blockAlign = fmt.getUint16(12, true);
      bits = fmt.getUint16(14, true);
      if (format === 65534) {
        if (size < 40 || fmt.getUint16(16, true) < 22)
          throw new Error("Incomplete extensible WAV format.");
        const guid = Array.from({ length: 12 }, (_, i) =>
          fmt.getUint8(28 + i),
        ).join(",");
        if (guid !== "0,0,16,0,128,0,0,170,0,56,155,113")
          throw new Error("Unsupported extensible WAV codec.");
        format = fmt.getUint32(24, true);
      }
    } else if (name === "ds64") {
      if (size < 28) throw new Error("Invalid RF64 metadata.");
      const ds = await audioRange(resource, offset + 8, offset + 35, signal);
      rf64Bytes = Number(ds.getBigUint64(8, true));
      if (!Number.isSafeInteger(rf64Bytes))
        throw new Error("RF64 file is too large.");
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
          `Cannot stream ${resource.name}. Use mono or stereo PCM (8/16/24/32-bit) or float WAV.`,
        );
      if (
        !dataBytes ||
        offset + 8 + dataBytes > resource.bytes ||
        dataBytes % blockAlign
      )
        throw new Error(`Truncated WAV data: ${resource.name}.`);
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
  throw new Error(`No supported audio data found in ${resource.name}.`);
}
export function pcmSample(
  view: DataView,
  offset: number,
  format: number,
  bits: number,
) {
  let value: number;
  if (format === 3)
    value =
      bits === 32
        ? view.getFloat32(offset, true)
        : view.getFloat64(offset, true);
  else if (bits === 8) value = (view.getUint8(offset) - 128) / 128;
  else if (bits === 16) value = view.getInt16(offset, true) / 32768;
  else if (bits === 24) {
    let raw =
      view.getUint8(offset) |
      (view.getUint8(offset + 1) << 8) |
      (view.getUint8(offset + 2) << 16);
    if (raw & 0x800000) raw -= 0x1000000;
    value = raw / 8388608;
  } else value = view.getInt32(offset, true) / 2147483648;
  return Number.isFinite(value) ? value : 0;
}
export async function wavBuffer(
  context: AudioContext,
  resource: Resource,
  info: WavInfo,
  start: number,
  end: number,
  signal: AbortSignal,
) {
  const first = Math.max(0, Math.round(start * info.sampleRate)),
    last = Math.min(info.frames, Math.round(end * info.sampleRate));
  if (last <= first) return null;
  // Include neighboring samples so browser resampling does not interpolate
  // against silence at each chunk edge. Only the requested interval is played.
  const readFirst = Math.max(0, first - 32),
    readLast = Math.min(info.frames, last + 32);
  const data = await audioRange(
    resource,
    info.dataOffset + readFirst * info.blockAlign,
    info.dataOffset + readLast * info.blockAlign - 1,
    signal,
  );
  signal.throwIfAborted();
  const buffer = context.createBuffer(
      info.channels,
      readLast - readFirst,
      info.sampleRate,
    ),
    bytes = info.bits / 8;
  for (let channel = 0; channel < info.channels; channel++) {
    const target = buffer.getChannelData(channel);
    for (let frame = 0; frame < target.length; frame++)
      target[frame] = pcmSample(
        data,
        frame * info.blockAlign + channel * bytes,
        info.format,
        info.bits,
      );
  }
  return { buffer, offset: (first - readFirst) / info.sampleRate };
}
