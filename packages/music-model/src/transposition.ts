export const chromaticSharps = [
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
export const chromaticFlats = [
  "C",
  "Db",
  "D",
  "Eb",
  "E",
  "F",
  "Gb",
  "G",
  "Ab",
  "A",
  "Bb",
  "B",
];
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
    const pitch = notePitch(root, accidental);
    return (preferFlats ? chromaticFlats : chromaticSharps)[
      (((pitch + semitones) % 12) + 12) % 12
    ];
  };
  return (
    note(match[1], match[2]) +
    match[3] +
    (match[4] ? "/" + note(match[4], match[5]) : "")
  );
}

function notePitch(root: string, accidental: string) {
  return (
    pitches[root] +
    (/[#♯]/.test(accidental) ? 1 : /[b♭]/.test(accidental) ? -1 : 0)
  );
}

export function transposeFromKey(
  chord: string,
  source: string,
  target: string,
  capo = 0,
) {
  const sourcePitch = notePitch(source.charAt(0), source.slice(1));
  const targetPitch = notePitch(target.charAt(0), target.slice(1));
  const interval = targetPitch - sourcePitch;
  const shift = (Number.isFinite(interval) ? interval : 0) - capo;
  const preferFlats = /[b♭]/.test(target) || target === "F";
  // A different spelling of the same key still changes the chord spellings.
  return transposeChord(
    chord,
    shift || (source !== target ? 12 : 0),
    preferFlats,
  );
}
