import type { Room } from "@church/slides-model";
import type { TrackTime } from "./track-time";

export type Cue = { ms: number; slideId: string };
type Target = Pick<
  TrackTime,
  "serviceId" | "itemId" | "trackId" | "arrangementId" | "musicalKey"
>;

export function trackCues(room: Room, target: Target) {
  if (room.service.id !== target.serviceId || room.service.isTemplate)
    return "mismatch";
  const item = room.items.find((i) => i.id === target.itemId);
  if (
    item?.kind !== "song" ||
    item.arrangementId !== target.arrangementId ||
    (item.scheduledKey && item.scheduledKey !== target.musicalKey)
  )
    return "mismatch";
  const sheet = room.trackTimings?.find(
    (s) =>
      s.arrangementId === target.arrangementId &&
      s.trackId === target.trackId &&
      s.musicalKey === target.musicalKey,
  );
  if (!sheet?.markers.length) return "missing";

  return lyricCues(item.lines, item.slides, sheet.markers);
}

export function lyricCues(
  lines: readonly { text: string }[],
  pages: readonly { id: string; start?: number; end?: number }[],
  markers: readonly { line: number; text: string; ms: number }[],
) {
  const slides = new Map<number, string>();
  for (const slide of pages) {
    if (slide.start === undefined || slide.end === undefined) continue;
    for (let i = slide.start; i <= slide.end && i < lines.length; i++)
      slides.set(i, slide.id);
  }
  const cues: Cue[] = [];
  for (const { ms, line, text } of markers) {
    const slideId = slides.get(line);
    if (!slideId || lines[line]?.text !== text) return "changed";
    // A marker on a second lyric in the same slide must not replay its
    // transition or actions. A later return to that slide is a new cue.
    if (cues.at(-1)?.slideId !== slideId) cues.push({ ms, slideId });
  }
  return cues;
}

export function activeCue(cues: Cue[], position: number) {
  const next = cues.findIndex((c) => c.ms > position);
  return {
    cue: next === -1 ? cues.at(-1) : cues[next - 1],
    future: cues[next],
  };
}

// Do not predict beyond a fresh report from the playing device.
const horizon = 1000;
export function slidePlaybackCue(
  cues: Cue[],
  time: import("./shared-transport").Timeline,
  now: number,
) {
  const age = now - time.at;
  if (!time.playing || time.fading || age > horizon || age < -250) return;
  const position = time.position * 1000 + age;
  if (time.scheduledFrom !== undefined && position < time.scheduledFrom * 1000)
    return;
  const { cue, future } = activeCue(cues, position);
  const delay =
    future && future.ms - position <= 250 && age < 750
      ? future.ms - position
      : undefined;
  return { cue, delay };
}

export function trackCueAt(cues: Cue[], time: TrackTime, now: number) {
  const playing = time.status === "playing";
  if (!playing && time.status !== "paused") return;
  const age = now - time.at;
  if (playing && Math.abs(age) > horizon) return;
  const position = time.position + (playing ? age : 0);
  if (position >= time.duration) return;
  const { cue, future } = activeCue(cues, position);
  const delay =
    playing &&
    future &&
    future.ms < time.duration &&
    future.ms - time.position <= horizon
      ? future.ms - position
      : undefined;
  return { cue, delay };
}

// Only offer timings that still resolve against the current lyric slide breaks.
export function timedSongs(room: Room | null) {
  const songs = new Map<string, { song: string; tracks: Map<string, Cue[]> }>();
  if (!room || room.service.isTemplate || !room.trackTimings?.length)
    return songs;
  for (const item of room.items) {
    if (item.kind !== "song" || !item.arrangementId) continue;
    const tracks = new Map<string, Cue[]>();
    for (const sheet of room.trackTimings) {
      if (
        sheet.arrangementId !== item.arrangementId ||
        (item.scheduledKey && sheet.musicalKey !== item.scheduledKey)
      )
        continue;
      const cues = lyricCues(item.lines, item.slides, sheet.markers);
      if (Array.isArray(cues) && cues.length) tracks.set(sheet.trackId, cues);
    }
    if (tracks.size)
      songs.set(item.id, { song: item.songId ?? item.arrangementId, tracks });
  }
  return songs;
}

// A track started behind a blackout may reveal its first cue. A blackout
// requested during playback must hold, even as new cues arrive.
export function trackBlackout() {
  let playing: string | undefined;
  let reveal = false;
  return (track: string | undefined, black: boolean) => {
    if (!black || !track) reveal = false;
    else if (track !== playing) reveal = true;
    playing = track;
    return black && !reveal;
  };
}
