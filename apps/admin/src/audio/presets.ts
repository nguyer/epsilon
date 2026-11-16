import {
  rehearsalPresetInput,
  rehearsalPresetLibraryInput,
  type RehearsalPreset,
  type RehearsalPresetLibrary,
  type RehearsalMix,
  type OutputRoute,
} from "@church/music-model";

export const PRESET_STORAGE_KEY = "church.rehearsal.presets.v1";
type ReadStorage = Pick<Storage, "getItem">;
type PresetStorage = ReadStorage & Pick<Storage, "setItem">;
export function readPresetLibrary(
  storage: ReadStorage,
): RehearsalPresetLibrary {
  const raw = storage.getItem(PRESET_STORAGE_KEY);
  if (raw === null) return { version: 1, presets: [] };
  try {
    return rehearsalPresetLibraryInput.parse(JSON.parse(raw));
  } catch {
    throw new Error(
      "Saved presets could not be read. They have not been overwritten.",
    );
  }
}
export function savePreset(
  storage: PresetStorage,
  input: RehearsalPreset,
  update: boolean,
): RehearsalPresetLibrary {
  const preset = rehearsalPresetInput.parse(input),
    library = readPresetLibrary(storage);
  const existing = library.presets.find((p) => p.id === preset.id);
  if (update && (!existing || existing.arrangementId !== preset.arrangementId))
    throw new Error(
      "This preset is no longer available. Reopen the player before saving.",
    );
  if (!update && existing)
    throw new Error("Preset ID already exists. Try saving again.");
  if (
    library.presets.some(
      (p) =>
        p.arrangementId === preset.arrangementId &&
        p.id !== preset.id &&
        p.name.toLocaleLowerCase() === preset.name.toLocaleLowerCase(),
    )
  )
    throw new Error(
      "That name is already used for this arrangement. Choose a different name or update the selected preset.",
    );
  const next = rehearsalPresetLibraryInput.parse({
    version: 1,
    presets: update
      ? library.presets.map((p) => (p.id === preset.id ? preset : p))
      : [...library.presets, preset],
  });
  storage.setItem(PRESET_STORAGE_KEY, JSON.stringify(next));
  return next;
}
export const routeValue = (route: OutputRoute) =>
  route.kind === "mono"
    ? `mono:${route.channel}`
    : `stereo:${route.firstChannel}`;
export function parseRoute(value: string): OutputRoute {
  const [kind, index] = value.split(":");
  return kind === "mono"
    ? { kind: "mono", channel: Number(index) }
    : { kind: "stereo", firstChannel: Number(index) };
}
export function routeAvailable(route: OutputRoute | null, channels: number) {
  if (!route) return false;
  const first = route.kind === "mono" ? route.channel : route.firstChannel;
  return (
    Number.isInteger(first) &&
    first >= 0 &&
    first + (route.kind === "stereo" ? 1 : 0) < channels
  );
}
export type PresetPlan = {
  master: number;
  tracks: Record<
    string,
    { volume: number; muted: boolean; route: OutputRoute | null }
  >;
  removed: number;
};
export function preparePreset(
  input: RehearsalPreset,
  arrangementId: string,
  stems: { id: string }[],
): PresetPlan {
  const preset = rehearsalPresetInput.parse(input);
  if (preset.arrangementId !== arrangementId)
    throw new Error("This preset belongs to a different arrangement.");
  const ids = new Set(stems.map((s) => s.id));
  return {
    master: preset.mix.master,
    tracks: Object.fromEntries(
      stems.map((stem) => [
        stem.id,
        preset.mix.tracks[stem.id] ?? { volume: 1, muted: false, route: null },
      ]),
    ),
    removed: Object.keys(preset.mix.tracks).filter((id) => !ids.has(id)).length,
  };
}
export function unresolvedTracks(plan: PresetPlan, channels: number) {
  return Object.keys(plan.tracks).filter(
    (id) => !routeAvailable(plan.tracks[id].route, channels),
  );
}
export function resolvePreset(
  plan: PresetPlan,
  channels: number,
): RehearsalMix {
  if (unresolvedTracks(plan, channels).length)
    throw new Error(
      "Choose an available output for every stem before applying this preset.",
    );
  return {
    master: plan.master,
    tracks: Object.fromEntries(
      Object.entries(plan.tracks).map(([id, track]) => [
        id,
        { ...track, route: track.route! },
      ]),
    ),
  };
}
