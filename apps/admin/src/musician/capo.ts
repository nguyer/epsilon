const sharps = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "A#",
  "B",
];
const flats = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
const pitches: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};
export function transposeChord(
  chord: string,
  semitones: number,
  preferFlats = false,
): string {
  if (!semitones) return chord;
  const match =
    /^([A-G])([#♯b♭]?)((?:(?:maj|min|dim|aug|sus|add|omit|no|m|M|Δ|ø|°)|[0-9()+#♯b♭-])*)(?:\/([A-G])([#♯b♭]?))?$/.exec(
      chord,
    );
  if (!match) return chord;
  const note = (root: string, accidental: string) => {
    const pitch =
      pitches[root] +
      (/[#♯]/.test(accidental) ? 1 : /[b♭]/.test(accidental) ? -1 : 0);
    return (preferFlats ? flats : sharps)[
      (((pitch + semitones) % 12) + 12) % 12
    ];
  };
  return (
    note(match[1], match[2]) +
    match[3] +
    (match[4] ? "/" + note(match[4], match[5]) : "")
  );
}

export function capoLine(line: string, capo: number, key = "") {
  const preferFlats = /[b♭]/.test(key) || key === "F";
  return capo
    ? line.replace(
        /\[([^\]\r\n]+)\]/g,
        (_, chord: string) => `[${transposeChord(chord, -capo, preferFlats)}]`,
      )
    : line;
}
export function capoKey(serviceId: string, itemId: string) {
  return `${serviceId}:${itemId}`;
}

export const transposeKeys = sharps.map((key, pitch) => ({
  value: key,
  label: key === flats[pitch] ? key : `${key} / ${flats[pitch]}`,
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
