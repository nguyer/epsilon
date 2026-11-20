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

export type PcmFormat = {
  channels: number;
  bits: number;
  format: number;
  blockAlign: number;
};
export function convertPcm(data: ArrayBuffer, info: PcmFormat) {
  const view = new DataView(data),
    frames = data.byteLength / info.blockAlign;
  return Array.from({ length: info.channels }, (_, channel) => {
    const samples = new Float32Array(frames);
    for (let frame = 0; frame < frames; frame++)
      samples[frame] = pcmSample(
        view,
        frame * info.blockAlign + (channel * info.bits) / 8,
        info.format,
        info.bits,
      );
    return samples;
  });
}
