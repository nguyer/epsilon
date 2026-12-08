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
  const names = preferFlats ? chromaticFlats : chromaticSharps;
  return transposeWithSpelling(chord, semitones, (pitch) => names[pitch]);
}

function pitchClass(pitch: number) {
  return ((pitch % 12) + 12) % 12;
}

function transposeWithSpelling(
  chord: string,
  semitones: number,
  spell: (pitch: number) => string,
): string {
  if (!semitones) return chord;
  const match =
    /^([A-G])([#♯b♭]?)((?:(?:maj|min|dim|aug|sus|add|omit|no|m|M|Δ|ø|°)|[0-9()+#♯b♭-])*)(?:\/([A-G])([#♯b♭]?))?$/.exec(
      chord,
    );
  if (!match) return chord;
  const note = (root: string, accidental: string) =>
    spell(pitchClass(notePitch(root, accidental) + semitones));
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
  // A different spelling of the same key still changes the chord spellings.
  const semitones = shift || (source !== target ? 12 : 0);
  if (!semitones) return chord;
  if (!Number.isFinite(targetPitch)) return transposeChord(chord, semitones);

  const shapePitch = pitchClass(targetPitch - capo);
  const shapeKey =
    shapePitch === pitchClass(targetPitch)
      ? target
      : commonKeyNames[shapePitch];
  const spellings = chordSpellings(shapeKey, shapePitch);
  return transposeWithSpelling(chord, semitones, (pitch) => spellings[pitch]);
}

const commonKeyNames = [
  "C",
  "Db",
  "D",
  "Eb",
  "E",
  "F",
  "F#",
  "G",
  "Ab",
  "A",
  "Bb",
  "B",
];
const commonChordNames = [
  "C",
  "C#",
  "D",
  "Eb",
  "E",
  "F",
  "F#",
  "G",
  "Ab",
  "A",
  "Bb",
  "B",
];
const noteLetters = "CDEFGAB";
const majorScaleSteps = [0, 2, 4, 5, 7, 9, 11];

const spellingCache = new Map<string, string[]>();

function chordSpellings(key: string, tonic: number) {
  const cacheKey = key[0] + tonic;
  const cached = spellingCache.get(cacheKey);
  if (cached) return cached;

  // Use the shape key's spelling for scale notes and common chord names
  // for chromatic notes, such as F# and C# when playing in F.
  const names = [...commonChordNames];
  const firstLetter = noteLetters.indexOf(key[0]);
  for (const [degree, step] of majorScaleSteps.entries()) {
    const letter = noteLetters[(firstLetter + degree) % noteLetters.length];
    const pitch = pitchClass(tonic + step);
    const accidental = pitchClass(pitch - pitches[letter] + 6) - 6;
    names[pitch] =
      letter + (accidental < 0 ? "b" : "#").repeat(Math.abs(accidental));
  }
  spellingCache.set(cacheKey, names);
  return names;
}
