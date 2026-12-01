import {
  chromaticFlats,
  chromaticSharps,
  musicalKeyLabel,
  transposeChord,
  transposeFromKey,
} from "@church/music-model";

export { transposeChord } from "@church/music-model";

export function capoLine(
  line: string,
  capo: number,
  key = "",
  sourceKey = key,
) {
  if (!capo && sourceKey === key) return line;
  return line.replace(
    /\[([^\]\r\n]+)\]/g,
    (_, chord: string) =>
      "[" + transposeFromKey(chord, sourceKey, key, capo) + "]",
  );
}
export function capoKey(serviceId: string, itemId: string) {
  return `${serviceId}:${itemId}`;
}

export const transposeKeys = chromaticSharps.map((key, pitch) => ({
  value: key,
  label: [...new Set([key, chromaticFlats[pitch]].map(musicalKeyLabel))].join(
    " / ",
  ),
}));
export function displayedKey(original: string, capo: number) {
  return transposeChord(original, 24 - capo);
}
export function capoForKey(original: string, target: string, current = 0) {
  return (
    Array.from({ length: 13 }, (_, n) => n)
      .filter((capo) => displayedKey(original, capo) === target)
      .sort(
        (a, b) =>
          Math.abs(a - current) - Math.abs(b - current) ||
          Math.abs(a) - Math.abs(b),
      )[0] ?? current
  );
}
