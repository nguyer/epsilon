type Line = { text: string };
type Cue = Line & { ms: number };
type Marker = Cue & { line: number };

function key(text: string) {
  const plain = text.normalize("NFC").trim().toLowerCase();
  return plain.replace(/[\s\p{P}]+/gu, " ").trim() || plain;
}

// Match by occurrence only when the counts agree. A partial chorus or
// instrumental passage with multiple possible destinations needs review.
function match(
  cues: readonly Cue[],
  lines: readonly Line[],
  hints: number[] = [],
): Marker[] {
  const positions = new Map<string, number[]>();
  lines.forEach(({ text }, i) => {
    const label = key(text);
    const list = positions.get(label) ?? [];
    list.push(i);
    positions.set(label, list);
  });
  const counts = new Map<string, number>();
  const labels = cues.map((c) => key(c.text));
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
  const seen = new Map<string, number>();
  return cues.map(({ ms, text }, i) => {
    const label = labels[i];
    const candidates = positions.get(label) ?? [];
    const occurrence = seen.get(label) ?? 0;
    seen.set(label, occurrence + 1);
    const hint = hints[i];
    const line =
      lines[hint] && key(lines[hint].text) === label
        ? hint
        : candidates.length === 1
          ? candidates[0]
          : candidates.length === counts.get(label)
            ? candidates[occurrence]
            : -1;
    return { ms, line, text: lines[line]?.text ?? text };
  });
}

export function importLrc(
  source: string,
  lines: readonly Line[],
): Marker[] | null {
  const cues: Cue[] = [];
  let offset = 0;
  let hints: number[] = [];
  for (const raw of source.split(/\r\n?|\n/)) {
    let row = raw.trim();
    if (!row) continue;
    const metadata = /^\[([a-z][\w-]*):(.*)\]$/i.exec(row);
    if (metadata) {
      const name = metadata[1].toLowerCase(),
        value = metadata[2].trim();
      if (name === "offset") {
        if (!/^[+-]?\d{1,8}$/.test(value)) return null;
        offset = Number(value);
      } else if (
        name === "epsilon-lines" &&
        value.length <= 16000 &&
        /^\d+(,\d+)*$/.test(value)
      ) {
        hints = value.split(",").map((n) => Number(n) - 1);
      }
      continue;
    }
    const times: number[] = [];
    while (row.startsWith("[")) {
      const stamp = /^\[(\d{1,4}):([0-5]\d)(?:[.:](\d{1,3}))?\]/.exec(row);
      if (!stamp) break;
      times.push(
        Number(stamp[1]) * 60000 +
          Number(stamp[2]) * 1000 +
          Number((stamp[3] ?? "").padEnd(3, "0")),
      );
      if (cues.length + times.length > 2000) return null;
      row = row.slice(stamp[0].length).trimStart();
    }
    if (!times.length || row.length > 4096) return null;
    for (const ms of times) cues.push({ ms, text: row });
  }
  if (!cues.length) return null;
  for (const cue of cues) {
    cue.ms = Math.max(0, cue.ms - offset);
    if (cue.ms > 86400000) return null;
  }
  cues.sort((a, b) => a.ms - b.ms);
  return match(cues, lines, hints.length === cues.length ? hints : []);
}

export function exportLrc(markers: readonly Marker[], lines: readonly Line[]) {
  const cues = [...markers].sort((a, b) => a.ms - b.ms);
  // Only add a metadata tag when plain LRC would lose the distinction
  // between identical lines. Validate hints against the lyrics on import.
  const rows: string[] = [];
  if (match(cues, lines).some((m, i) => m.line !== cues[i].line)) {
    rows.push("[epsilon-lines:" + cues.map((m) => m.line + 1).join(",") + "]");
  }
  for (const { ms, text } of cues) {
    const minutes = String(Math.floor(ms / 60000)).padStart(2, "0");
    const seconds = String(Math.floor(ms / 1000) % 60).padStart(2, "0");
    const fraction = String(ms % 1000)
      .padStart(3, "0")
      .replace(/0$/, "");
    rows.push("[" + minutes + ":" + seconds + "." + fraction + "]" + text);
  }
  return rows.join("\n") + "\n";
}
