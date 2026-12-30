import { z } from "zod";
import {
  arrangementInput,
  musicalKeyInput,
  stemPartInput,
  type Pad,
  type Resource,
} from "@church/music-model";
import {
  audioActionsFor,
  type DeckItem,
  type Room,
} from "@church/slides-model";
import type { AudioCatalog } from "./offline-presentation";
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const resource = z.object({
  id: z.string().regex(/^(media:)?[a-zA-Z0-9_-]{1,128}$/),
  name: z.string().max(1024),
  mime: z.string().max(128),
  bytes: z
    .number()
    .int()
    .positive()
    .max(64 * 1024 ** 3),
  kind: z.enum(["stem", "practice"]),
  musicalKey: musicalKeyInput.optional(),
  part: stemPartInput.nullish(),
});
// Controllers without a music output only need the cache key and size.
const supply = z.array(resource.pick({ id: true, bytes: true })).max(4096);
export function parseSupply(raw: unknown) {
  const parsed = supply.safeParse(raw);
  if (!parsed.success) return;
  return new Map<string, Resource>(
    parsed.data.map((file) => [
      file.id,
      { ...file, name: "", kind: "practice", mime: "audio/unknown" },
    ]),
  );
}
const arrangement = arrangementInput
  .omit({ chart: true })
  .extend({ id, songId: id, resources: z.array(resource) });
const manifest = z.object({
  songs: z.record(
    id,
    z.object({
      id,
      title: z.string().max(200),
      arrangements: z.array(arrangement),
    }),
  ),
  media: z.record(id, resource),
  pads: z.array(
    z.object({ id, name: z.string().max(200), resources: z.array(resource) }),
  ),
  choices: z.record(id, z.string().max(128)),
});
export type Music = AudioCatalog & {
  pads: Pad[];
  choices: Record<string, string>;
};
export type MusicRoom = Room & { music?: Music };
// Rebuild only the playback subset. Never send charts, alternate keys, trash or personal settings.
export function parseMusic(raw: unknown): Music | undefined {
  const result = manifest.safeParse(raw);
  if (!result.success) return;
  const { songs, media, pads, choices } = result.data;
  return {
    songs: Object.fromEntries(
      Object.entries(songs).map(([key, s]) => [
        key,
        {
          ...s,
          author: "",
          lyrics: "",
          ccli: "",
          arrangements: s.arrangements.map((a) => ({
            ...a,
            chart: "",
            trashedResources: [],
          })),
        },
      ]),
    ),
    media,
    pads: pads.map((p) => ({ ...p, trashedResources: [] })),
    choices,
  };
}
export function projectMusic(
  items: DeckItem[],
  catalog: AudioCatalog,
  files: Resource[],
  pads: Pad[],
  choices: Record<string, string>,
) {
  const refs = new Set(files.map((r) => r.id));
  const used = new Set<string>();
  for (const item of items) {
    if (item.arrangementId) used.add(item.arrangementId);
    for (const entry of audioActionsFor(item).playlist)
      if (entry.source === "songs") used.add(entry.arrangementId);
  }
  const songs = Object.fromEntries(
    Object.values(catalog.songs).flatMap((s) => {
      const arrangements = s.arrangements
        .filter((a) => used.has(a.id))
        .map((a) => ({
          ...a,
          songId: s.id,
          resources: a.resources.filter((r) => refs.has(r.id)),
        }));
      return arrangements.length
        ? [[s.id, { id: s.id, title: s.title, arrangements }]]
        : [];
    }),
  );
  return parseMusic({
    songs,
    media: Object.fromEntries(
      Object.entries(catalog.media).filter(([, r]) => refs.has(r.id)),
    ),
    pads,
    choices: Object.fromEntries(
      Object.entries(choices).filter(([key]) => used.has(key)),
    ),
  });
}
export function withMusic(
  deck: Room,
  items: DeckItem[],
  music: Music,
): MusicRoom {
  const source = new Map(items.map((i) => [i.id, i]));
  return {
    ...deck,
    music,
    items: deck.items.map((i) => {
      const original = source.get(i.id);
      return original
        ? {
            ...i,
            songId: original.songId,
            arrangementId: original.arrangementId,
            scheduledKey: original.scheduledKey,
            audioActions: audioActionsFor(original),
          }
        : i;
    }),
  };
}
export function musicFiles(music: Music) {
  const files = [
    ...Object.values(music.media),
    ...Object.values(music.songs).flatMap((s) =>
      s.arrangements.flatMap((a) => a.resources),
    ),
    ...music.pads.flatMap((p) => p.resources),
  ];
  return new Map(files.map((r) => [r.id, r]));
}
export const audioPrefix = "session-audio/";
export function musicRange(files: Map<string, Resource>, url: string) {
  if (!url.startsWith(audioPrefix)) return;
  const parts = url.slice(audioPrefix.length).split("/");
  if (
    parts.length !== 3 ||
    !parts.slice(1).every((n) => /^(0|[1-9][0-9]*)$/.test(n))
  )
    return;
  const file = files.get(parts[0]),
    start = Number(parts[1]),
    end = Number(parts[2]);
  if (
    !file ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end < start ||
    end >= file.bytes ||
    end - start >= 8 * 1024 * 1024
  )
    return;
  return { file, start, end };
}
