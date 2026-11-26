import { confidenceRows, type ConfidenceState } from "@church/slides-model";

// Slice both rows at the same column so wrapped chords retain their lyric anchor.
export function wrapConfidenceRow(
  row: { text: string; chords: string },
  columns: number,
) {
  return wrapConfidenceRowWithOffsets(row, columns).map(({ text, chords }) => ({
    text,
    chords,
  }));
}
export function wrapConfidenceRowWithOffsets(
  row: { text: string; chords: string },
  columns: number,
) {
  const text = Array.from(row.text),
    chords = Array.from(row.chords);
  const result: { text: string; chords: string; start: number; end: number }[] =
    [];
  let start = 0;
  const length = Math.max(text.length, chords.length);
  while (start < length) {
    let end = Math.min(length, start + Math.max(1, columns));
    if (end < length) {
      for (let cut = end; cut > start; cut--) {
        if (
          (!text[cut] || text[cut] === " ") &&
          (!chords[cut] || chords[cut] === " ") &&
          (!chords[cut - 1] || chords[cut - 1] === " ")
        ) {
          end = cut;
          break;
        }
      }
    }
    result.push({
      start,
      end,
      text: text.slice(start, end).join("").trimEnd(),
      chords: chords.slice(start, end).join("").trimEnd(),
    });
    start = end;
    while (
      start < length &&
      (!text[start] || text[start] === " ") &&
      (!chords[start] || chords[start] === " ")
    )
      start++;
  }
  return result.length ? result : [{ text: "", chords: "", start: 0, end: 1 }];
}

export function confidenceLayout(
  output: ConfidenceState,
  width: number,
  height: number,
) {
  const scale = Math.min(width / 1280, height / 720);
  const font = Math.max(1, 56 * scale);
  const columns = Math.max(1, Math.floor((width * 0.96) / (font * 0.61)));
  const rows = output.lines.flatMap((line) =>
    wrapConfidenceRow(confidenceRows(line), columns),
  );
  const next =
    output.nextLine || output.nextChords?.length
      ? wrapConfidenceRow(
          confidenceRows({
            text: output.nextLine,
            chords: output.nextChords ?? [],
          }),
          columns,
        )
      : [];
  return { rows, next, font };
}
