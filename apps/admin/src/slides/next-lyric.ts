// Individual lyric markers can share one slide, so the collapsed slide cues
// cannot tell the editor which line is next.
export function nextLyricLine(
  markers: readonly { ms: number; line: number }[],
  positionMs: number,
) {
  const next = markers.find((m) => m.ms > Math.round(positionMs));
  if (next) return next.line;
  const last = markers.at(-1);
  return last ? last.line + 1 : 0;
}
