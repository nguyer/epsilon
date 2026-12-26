import { appStorage } from "../platform/preferences";
import {
  musicalKeyLabel,
  type MusicalKey,
  type Pad,
  type Resource,
} from "@church/music-model";

export function padParts(pad: Pad | undefined, key: MusicalKey | undefined) {
  // These legacy spellings are kept distinct in some song lists but sound the same.
  const pitch = (value: MusicalKey) =>
    value === "G#" ? "Ab" : musicalKeyLabel(value);
  return pad && key
    ? pad.resources.filter(
        (part) => part.musicalKey && pitch(part.musicalKey) === pitch(key),
      )
    : [];
}

export function padChannelName(filename: string) {
  const name = filename.replace(/\.[^.]+$/, "").trim() || filename;
  // A note must be a separate token so, for example, Bass keeps its first letter.
  return name.replace(/^[A-G][#♯b♭]?[\s._-]+/iu, "").trim() || name;
}

export type PadTarget = { arrangementId: string; musicalKey: MusicalKey };
export function padForTarget(
  catalog: Pad[],
  choices: Record<string, string>,
  { arrangementId, musicalKey }: PadTarget,
) {
  const choice = choices[arrangementId];
  if (choice === "") return;
  return (
    catalog.find((pad) => pad.id === choice) ??
    catalog.find((pad) => padParts(pad, musicalKey).length > 0)
  );
}

export function padResources(
  catalog: Pad[],
  choices: Record<string, string>,
  targets: readonly PadTarget[],
): Resource[] {
  return [
    ...new Map(
      targets.flatMap((target) =>
        padParts(padForTarget(catalog, choices, target), target.musicalKey).map(
          (part) => [part.id, part] as const,
        ),
      ),
    ).values(),
  ];
}

export function readCatalog(key: string): Pad[] {
  try {
    const value: unknown = JSON.parse(appStorage().getItem(key) ?? "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}
