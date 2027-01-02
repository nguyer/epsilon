import { chartLyrics } from "@church/slides-model";

// Align unchanged characters so chords stay attached even across multiple
// corrections or a line split. Keep markup out of the editable surface.
function rewrite(raw: string, next: string): string | null {
  const tokens: { at: number; value: string }[] = [];
  let before = "";
  for (const row of raw.split("\n")) {
    if (before) before += "\n";
    const parts = row.split(/(\[[^\]]*\]|<[^>]*>)/g);
    const plain = parts.filter((_, i) => i % 2 === 0).join("");
    const left = plain.length - plain.trimStart().length,
      right = plain.trimEnd().length;
    let pos = 0;
    for (const [i, value] of parts.entries()) {
      if (i % 2) tokens.push({ at: before.length, value });
      else {
        for (const c of value) {
          if (pos < left || pos >= right)
            tokens.push({ at: before.length, value: c });
          else before += c;
          pos += c.length;
        }
      }
    }
  }
  if (before === next) return raw;
  if (!tokens.length) return next;
  if (before.length > 2000 || next.length > 2000) return null;
  const a = Array.from(before),
    b = Array.from(next);
  const lengths = Array.from(
    { length: a.length + 1 },
    () => new Uint16Array(b.length + 1),
  );
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      lengths[i][j] =
        a[i] === b[j]
          ? 1 + lengths[i + 1][j + 1]
          : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
  const offsets = new Map<number, number>();
  let x = 0,
    y = 0,
    i = 0,
    j = 0;
  while (i < a.length) {
    if (a[i] === b[j]) {
      offsets.set(x, y);
      x += a[i++].length;
      y += b[j++].length;
    } else if (j < b.length && lengths[i][j + 1] > lengths[i + 1][j]) {
      y += b[j++].length;
    } else {
      offsets.set(x, y);
      x += a[i++].length;
    }
  }
  offsets.set(x, next.length);
  // Newlines and spaces are interchangeable for chord placement. A chord
  // starting a word must follow it onto the next slide, even if the word
  // was corrected at the same time.
  const words = Array.from(before.matchAll(/\S+/gu));
  const revised = Array.from(next.matchAll(/\S+/gu));
  let result = "",
    last = 0;
  for (const token of tokens) {
    let at = offsets.get(token.at)!;
    if (token.value.startsWith("[")) {
      const word = words.findIndex((w) => w.index === token.at);
      if (word !== -1) {
        if (words.length === revised.length) at = revised[word].index!;
        else if (
          !revised.some(
            (w) =>
              w.index === at &&
              (words.length < revised.length || w[0] === words[word][0]),
          )
        )
          return null;
      }
    }
    if (at < last) return null;
    result += next.slice(last, at) + token.value;
    last = at;
  }
  return result + next.slice(last);
}

export function editLyrics(
  chart: string,
  start: number,
  end: number,
  text: string,
  merge = false,
): string | null {
  const { sourceRows, lines } = chartLyrics(chart);
  const rows = chart.split(/\r?\n/);
  const ids = sourceRows.slice(start, end + 1);
  if (ids.some((id, i) => i > 0 && id <= ids[i - 1])) return null;
  if (
    !ids.length ||
    ids.length !== end - start + 1 ||
    start < 0 ||
    lines.slice(start, end + 1).some((l) => !l.text)
  )
    return null;
  const next = text
    .replace(/\r\n?/g, "\n")
    .trim()
    .split("\n")
    .map((s) => s.trim());
  if (next.some((s) => /[[\]{}<>]|^#/.test(s))) return null;
  const first = ids[0],
    last = ids[ids.length - 1];
  const previous = sourceRows[start - 1];
  if (
    merge &&
    (!lines[start - 1]?.text ||
      previous >= first - 1 ||
      rows.slice(previous + 1, first).some((s) => s.trim()))
  )
    return null;
  const visible = next.filter(Boolean);
  if (!visible.length) {
    // Clear only the source lyrics. Preserve the column of every chord and
    // leave comments, directives and any intervening instrumental rows alone.
    for (const id of ids) {
      rows[id] = rows[id]
        .replace(/\[[^\]]*\]|<[^>]*>|./gu, (token) =>
          token.startsWith("[") || token.startsWith("<") ? token : " ",
        )
        .trimEnd();
    }
    return rows.join(chart.includes("\r\n") ? "\r\n" : "\n");
  }
  // New text after the original slide must not pull trailing chords into it.
  const append =
    next[ids.length] === "" &&
    ids.every((_, i) => next[i] === lines[start + i].text.trim());
  if (visible.length === ids.length || append) {
    // Preserve intervening comments, chord-only lines and other hidden rows.
    let k = 0;
    for (const id of ids) {
      const begin = k;
      while (!next[k]) k++;
      const updated = rewrite(rows[id], next[k]);
      if (updated === null) return null;
      rows[id] = "\n".repeat(k - begin) + updated;
      k++;
    }
    if (append) rows[last] += "\n" + next.slice(k).join("\n");
  } else {
    if (ids.some((id, i) => id !== first + i)) return null;
    const updated = rewrite(
      rows.slice(first, last + 1).join("\n"),
      next.join("\n"),
    );
    if (updated === null) return null;
    rows.splice(first, ids.length, updated);
  }
  if (merge) rows.splice(previous + 1, first - previous - 1);
  const result = rows
    .join("\n")
    .replace(/\n/g, chart.includes("\r\n") ? "\r\n" : "\n");
  const output = chartLyrics(result);
  const offset = merge ? previous + 1 : first;
  // Reject reinterpretation as directives, notation or section headings.
  const distinct = new Map<number, string>();
  output.lines.forEach((l, i) => distinct.set(output.sourceRows[i], l.text));
  const rendered = [...distinct].filter(
    ([row]) =>
      row >= offset && row <= offset + last - first + next.length - ids.length,
  );
  if (
    rendered.length !== visible.length ||
    rendered.some(([, line], i) => line !== visible[i])
  )
    return null;
  return result;
}
