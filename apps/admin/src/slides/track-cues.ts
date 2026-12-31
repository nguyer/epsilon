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

// The sender reports every 250 ms. Only predict within a short window of
// a fresh report so stalled or disconnected players can't run the show.
const horizon = 1000;
export function trackCueAt(cues: Cue[], time: TrackTime, now: number) {
  const playing = time.status === "playing";
  if (!playing && time.status !== "paused") return;
  const age = now - time.at;
  if (playing && Math.abs(age) > horizon) return;
  const position = time.position + (playing ? age : 0);
  if (position >= time.duration) return;
  const next = cues.findIndex((c) => c.ms > position);
  const cue = next === -1 ? cues.at(-1) : cues[next - 1];
  const future = cues[next];
  const delay =
    playing &&
    future &&
    future.ms < time.duration &&
    future.ms - time.position <= horizon
      ? future.ms - position
      : undefined;
  return { cue, delay };
}
