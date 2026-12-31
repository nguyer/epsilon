import type { TrackTime } from "../slides/track-time";
import type { AlbumArt, Arrangement } from "@church/music-model";
import type { CachedPdf } from "../offline/store";
import { layoutChart } from "./chord-chart";
import { readerPage } from "./reader-page";
export type ReaderSong = {
  trackTimings?: Arrangement["trackTimings"];
  localPdfs?: { id: string; bytes: number }[];
  itemId: string;
  title: string;
  arrangementInfo: string;
  identity: string;
  arrangementId?: string;
  albumArt?: AlbumArt;
  chart: string;
  capo?: number;
  lyricsOnly?: boolean;
  musicalKey?: string;
  sourceKey?: string;
  resourceId: string | null;
  pdfs?: Record<string, CachedPdf>;
  ready: boolean;
};
export type ReaderSelection = { itemId: string; page: number };
export type ReaderSheet = {
  key: string;
  song: ReaderSong;
  page: number;
  layout: ReturnType<typeof layoutChart> | null;
  ready: boolean;
};
export function readerSheets(
  songs: ReaderSong[],
  width: number,
  height: number,
  pdfCounts: ReadonlyMap<string, number>,
) {
  return songs.flatMap((song): ReaderSheet[] => {
    const layout =
      song.ready && !song.resourceId && width > 0 && height > 0
        ? layoutChart(
            song.chart,
            width,
            height,
            song.capo,
            song.musicalKey,
            song.lyricsOnly,
            song.sourceKey,
          )
        : null;
    const count = song.resourceId
      ? pdfCounts.get(song.resourceId)
      : layout?.pages.length;
    return Array.from({ length: count || 1 }, (_, page) => ({
      key: `${song.itemId}:${song.resourceId ?? "chart"}:${page}`,
      song,
      page,
      layout,
      ready: song.ready && !!count,
    }));
  });
}
export function sheetIndex(sheets: ReaderSheet[], selection: ReaderSelection) {
  const matches = sheets.flatMap((sheet, index) =>
    sheet.song.itemId === selection.itemId ? [index] : [],
  );
  return matches[readerPage(selection.page, matches.length)] ?? 0;
}
export function snappedSheet(left: number, width: number, count: number) {
  if (width <= 0 || !count) return null;
  const index = Math.max(0, Math.min(count - 1, Math.round(left / width)));
  return Math.abs(left - index * width) <= 1.5 ? index : null;
}

/** A mouse flick has the same one-page stop as native touch scroll snapping. */
export function mouseSheet(
  left: number,
  startLeft: number,
  velocity: number,
  width: number,
  count: number,
) {
  if (width <= 0 || !count) return 0;
  const origin = Math.round(startLeft / width);
  const projected = Math.round((left - velocity * 140) / width);
  return Math.max(
    0,
    Math.min(count - 1, Math.max(origin - 1, Math.min(origin + 1, projected))),
  );
}

/** Each service item owns one continuous sticky region, including multi-page PDFs. */
export function groupSheets(sheets: readonly ReaderSheet[]) {
  const groups: { itemId: string; start: number; pages: ReaderSheet[] }[] = [];
  sheets.forEach((sheet, index) => {
    const itemId = sheet.song.itemId;
    const last = groups.at(-1);
    if (last?.itemId === itemId) last.pages.push(sheet);
    else groups.push({ itemId, start: index, pages: [sheet] });
  });
  return groups;
}

export function playingRow(
  sheet: ReaderSheet | undefined,
  serviceId: string,
  time: TrackTime | undefined,
  now: number,
) {
  if (
    !sheet?.layout ||
    !time ||
    time.serviceId !== serviceId ||
    time.itemId !== sheet.song.itemId ||
    time.arrangementId !== sheet.song.arrangementId ||
    time.musicalKey !== sheet.song.musicalKey
  )
    return;
  if (time.status !== "playing" && time.status !== "paused") return;
  const elapsed = time.status === "playing" ? now - time.at : 0;
  if (Math.abs(elapsed) > 1000 || time.position + elapsed >= time.duration)
    return;
  const markers = sheet.song.trackTimings?.find(
    (t) => t.trackId === time.trackId && t.musicalKey === time.musicalKey,
  )?.markers;
  if (!markers) return;
  let low = 0,
    high = markers.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (markers[mid].ms <= time.position + elapsed) low = mid + 1;
    else high = mid;
  }
  const marker = markers[low - 1];
  if (!marker) return;
  const row = sheet.layout.lyricRows[marker.line];
  return row?.text === marker.text ? row.source : undefined;
}
