import {
  keys,
  type Arrangement,
  type Resource,
  type MusicalKey,
} from "@church/music-model";

export function timingTracks(a: Pick<Arrangement, "musicalKey" | "resources">) {
  const result: { key: MusicalKey; id: string; files: Resource[] }[] = [];
  for (const key of keys) {
    const files = a.resources.filter(
      (f) => !f.local && (f.musicalKey ?? a.musicalKey) === key,
    );
    const stems = files.filter((f) => f.kind === "stem");
    if (stems.length) result.push({ key, id: "multitrack", files: stems });
    for (const file of files)
      if (file.kind === "practice")
        result.push({ key, id: file.id, files: [file] });
  }
  return result;
}
export function selectTimingTrack(
  tracks: ReturnType<typeof timingTracks>,
  key?: string | null,
  id?: string,
  defaultKey?: string,
) {
  return (
    tracks.find((t) => t.key === key && t.id === id) ??
    tracks.find((t) => t.key === key) ??
    tracks.find((t) => t.key === defaultKey) ??
    tracks[0]
  );
}
