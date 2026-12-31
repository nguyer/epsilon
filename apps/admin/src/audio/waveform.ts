// Combine squared, gain-weighted peaks on the track clock. Shorter stems
// end in silence rather than stretching to the longest recording.
export function mixPeaks(
  peaks: Record<string, Uint8Array | null>,
  gains: Record<string, number>,
  length: number,
) {
  const energy = new Float32Array(length);
  for (const [id, stem] of Object.entries(peaks)) {
    const gain = gains[id] ?? 1;
    if (!stem || !gain) continue;
    for (let i = 0; i < Math.min(length, stem.length); i++) {
      const level = (stem[i] / 255) ** 2 * gain;
      energy[i] += level * level;
    }
  }
  for (let i = 0; i < length; i++)
    energy[i] = Math.min(1, Math.sqrt(energy[i]));
  return energy;
}
