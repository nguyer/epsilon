import { transposeFromKey } from "@church/music-model";
import {
  sameLyricLayout,
  chartChangedWarning,
  lyricLines,
  withReconciledTimings,
  lyricSlides,
  outputForSlide,
  projectionSource,
  type Room,
  type DeckItem,
  type OutputState,
} from "@church/slides-model";
import { pendingSongs } from "../offline/songs";
import { fileKey } from "../platform/files";

export async function parseSong(chart: string | null, musicalKey?: string) {
  const parsed = lyricLines(chart ?? "");
  const sourceHash = await fileKey(projectionSource(chart, parsed.lines));
  return (target?: string | null) => ({
    sourceHash,
    warnings: parsed.warnings,
    lines:
      musicalKey && target && target !== musicalKey
        ? parsed.lines.map((line) => ({
            ...line,
            chords: line.chords?.map((c) => ({
              ...c,
              chord: transposeFromKey(c.chord, musicalKey, target),
            })),
          }))
        : parsed.lines,
  });
}

// Read only local changes. A previously cached library entry may be older than
// the presentation itself. Finish hashing before entering a storage transaction.
export async function pendingLyrics(user: string, items: DeckItem[]) {
  const ids = new Set(
    items.filter((i) => i.kind === "song").map((i) => i.arrangementId),
  );
  const songs = new Map<string, Awaited<ReturnType<typeof parseSong>>>();
  if (ids.size)
    for (const { edit, create } of await pendingSongs(user)) {
      if (edit.kind !== "arrangement" || !ids.has(edit.id)) continue;
      if (
        !create &&
        edit.base.chart === edit.value.chart &&
        edit.base.musicalKey === edit.value.musicalKey
      )
        continue;
      songs.set(
        edit.id,
        await parseSong(edit.value.chart, edit.value.musicalKey),
      );
    }
  return projectLyrics(songs);
}
export function projectSongItem(
  item: DeckItem,
  song: Awaited<ReturnType<typeof parseSong>>,
): DeckItem {
  const projected = song(item.scheduledKey);
  const saved = item.record.data as { sourceHash?: string } | null;
  const stable = sameLyricLayout(item.lines, projected.lines);
  const keepRecord = stable && saved?.sourceHash === item.sourceHash;
  const changed =
    !keepRecord &&
    saved?.sourceHash &&
    saved.sourceHash !== projected.sourceHash;
  const style = changed ? { ...item.style, lyricBoxes: undefined } : item.style;
  return {
    ...item,
    ...projected,
    ...(keepRecord && {
      record: {
        ...item.record,
        data: { ...saved, sourceHash: projected.sourceHash },
      },
    }),
    ...(stable &&
      item.audioActions?.sourceHash === item.sourceHash && {
        audioActions: {
          ...item.audioActions,
          sourceHash: projected.sourceHash,
        },
      }),
    style,
    warnings: changed
      ? [...projected.warnings, chartChangedWarning]
      : projected.warnings,
    slides: lyricSlides(projected.lines, style),
  };
}
export function projectLyrics(
  songs: Map<string, Awaited<ReturnType<typeof parseSong>>>,
) {
  return (room: Room): Room => {
    if (!songs.size) return room;
    const items = room.items.map((item) => {
      const song = item.arrangementId && songs.get(item.arrangementId);
      if (item.kind !== "song" || !song) return item;
      return projectSongItem(item, song);
    });
    const next = withReconciledTimings(room, items);
    const live = room.live.data as OutputState | null;
    if (live?.itemId && !live.blank) {
      const index = items.findIndex((i) => i.id === live.itemId);
      const item = items[index];
      if (item && item !== room.items[index]) {
        const slide =
          item.slides.find((s) => s.id === live.slideId) ?? item.slides[0];
        next.live = {
          ...room.live,
          data: slide ? outputForSlide(next, item, slide, live) : null,
        };
      }
    }
    return next;
  };
}

export async function withLocalLyrics(user: string, room: Room) {
  return (await pendingLyrics(user, room.items))(room);
}
