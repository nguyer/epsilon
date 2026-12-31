import type { LyricLine, TrackTimings, Room } from "./index.js";

type Line = Pick<LyricLine, "text" | "section">;
type Markers = TrackTimings["markers"];

function normalized(value: string) {
  return value
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\p{P}\s]+/gu, " ")
    .trim();
}

function identity(line: Line) {
  // Instrumental lines have no displayed text. Their sections distinguish them.
  return line.text.trim()
    ? "lyric:" + normalized(line.text)
    : "section:" + normalized(line.section);
}

function positions(keys: string[]) {
  const result = new Map<string, number[]>();
  keys.forEach((key, i) => {
    const rows = result.get(key) ?? [];
    rows.push(i);
    result.set(key, rows);
  });
  return result;
}

// Use a conservative similarity check for adjacent edits. A changed word or
// a spelling correction can survive even when several lines change together.
function related(a: string, b: string) {
  const left = normalized(a),
    right = normalized(b);
  if (!left || !right) return false;
  let start = 0,
    end = 0;
  const short = Math.min(left.length, right.length);
  while (start < short && left[start] === right[start]) start++;
  while (
    end < short - start &&
    left[left.length - 1 - end] === right[right.length - 1 - end]
  )
    end++;
  if (start + end >= Math.max(left.length, right.length) * 0.6) return true;
  const words = new Set(left.split(" "));
  const other = new Set(right.split(" "));
  let matches = 0;
  for (const word of words) if (other.has(word)) matches++;
  return matches >= 2 && matches * 2 >= Math.max(words.size, other.size);
}

// Build the correspondence once for all keys and mixes of this arrangement.
// Only the lyric reference changes; never reorder or rescale recording time.
export function reconcileTimings(
  before: readonly Line[],
  after: readonly Line[],
) {
  const old = before.map(identity),
    current = after.map(identity);
  const original = positions(old),
    revised = positions(current);
  const map = new Map<number, number>();
  const used = new Set<number>();
  function pair(i: number, j: number) {
    if (map.has(i) || used.has(j)) return;
    map.set(i, j);
    used.add(j);
  }
  // An isolated edit can change one occurrence of a repeated refrain.
  // Keep its neighbors in place before trying to match by occurrence.
  if (old.length === current.length) {
    const differences = old.reduce(
      (n, key, i) => n + Number(key !== current[i]),
      0,
    );
    if (differences === 1 && old.length > 1) {
      old.forEach((key, i) => {
        if (key === current[i] || (before[i].text && after[i].text)) pair(i, i);
      });
    }
  }
  // Unique exact matches also anchor sections that move as a block.
  for (const [key, indices] of original) {
    const targets = revised.get(key);
    if (indices.length === 1 && targets?.length === 1)
      pair(indices[0], targets[0]);
  }
  // Extend anchors through repeated lyrics. If an occurrence was added
  // or removed, do not choose between several identical adjacent lines.
  function extend(i: number, step: number) {
    const target = map.get(i);
    if (target === undefined) return;
    const j = target + step;
    i += step;
    if (!old[i] || old[i] !== current[j]) return;
    const key = old[i];
    if (
      original.get(key)!.length !== revised.get(key)!.length &&
      (old[i + step] === key || current[j + step] === key)
    )
      return;
    pair(i, j);
  }
  for (let i = 0; i < old.length; i++) extend(i, 1);
  for (let i = old.length - 1; i >= 0; i--) extend(i, -1);
  // Unchanged runs of repeated lines may have no unique anchor at all.
  for (const [key, indices] of original) {
    const targets = revised.get(key);
    if (indices.length !== targets?.length) continue;
    if (indices.some((i, n) => map.has(i) && map.get(i) !== targets[n]))
      continue;
    indices.forEach((i, n) => pair(i, targets[n]));
  }
  // A moved line may have been corrected in the same edit. Accept only
  // mutual, unambiguous matches. Bound comparisons on wholesale rewrites.
  const missing = old.flatMap((key, i) =>
    !map.has(i) && before[i].text && !revised.has(key) ? [i] : [],
  );
  const added = current.flatMap((key, j) =>
    !used.has(j) && after[j].text && !original.has(key) ? [j] : [],
  );
  if (
    missing.length * added.length <= 4096 &&
    missing.length <= 128 &&
    added.length <= 128
  ) {
    const candidates = new Map<number, number>();
    const counts = new Map<number, number>();
    for (const i of missing) {
      for (const j of added) {
        if (!related(before[i].text, after[j].text)) continue;
        candidates.set(i, candidates.has(i) ? -1 : j);
        counts.set(j, (counts.get(j) ?? 0) + 1);
      }
    }
    for (const [i, j] of candidates)
      if (j >= 0 && counts.get(j) === 1) pair(i, j);
  }
  // Multiple identical corrections in repeated sections are safe when
  // both surrounding anchors and the number of occurrences agree.
  if (old.length === current.length) {
    for (const i of missing) {
      if (
        map.has(i) ||
        used.has(i) ||
        !after[i].text ||
        original.has(current[i])
      )
        continue;
      if (original.get(old[i])!.length !== revised.get(current[i])!.length)
        continue;
      if (
        (i === 0 || map.get(i - 1) === i - 1) &&
        (i === old.length - 1 || map.get(i + 1) === i + 1) &&
        related(before[i].text, after[i].text)
      )
        pair(i, i);
    }
  }
  return (markers: Markers): Markers =>
    markers.map((marker) => {
      if (marker.line < 0) return marker;
      if (before[marker.line]?.text !== marker.text)
        return { ...marker, line: -1 };
      const line = map.get(marker.line);
      // An unresolved marker retains its original lyric for the review picker.
      // An invalid index prevents a later insertion from silently claiming it.
      if (line === undefined) return { ...marker, line: -1 };
      const text = after[line].text;
      return marker.line === line && marker.text === text
        ? marker
        : { ...marker, line, text };
    });
}

export function withReconciledTimings(room: Room, items: Room["items"]): Room {
  if (!room.trackTimings?.length) return { ...room, items };
  const remaps = new Map<string, ReturnType<typeof reconcileTimings>>();
  for (const item of items) {
    const id = item.arrangementId;
    if (!id || remaps.has(id)) continue;
    const prior = room.items.find((other) => other.arrangementId === id);
    if (prior && prior.lines !== item.lines)
      remaps.set(id, reconcileTimings(prior.lines, item.lines));
  }
  if (!remaps.size) return { ...room, items };
  return {
    ...room,
    items,
    trackTimings: room.trackTimings.map((sheet) => {
      const apply = remaps.get(sheet.arrangementId);
      return apply ? { ...sheet, markers: apply(sheet.markers) } : sheet;
    }),
  };
}
