// Treat a lyric line as the smallest safe unit. A concurrent chord or lyric
// edit on the same line needs a musician to choose the intended wording.
export function mergeChart(
  base: string,
  current: string,
  incoming: string,
): string | undefined {
  if (current === incoming || incoming === base) return current;
  if (current === base) return incoming;
  const b = base.split("\n"),
    a = current.split("\n"),
    c = incoming.split("\n");
  if (a.length === b.length && c.length === b.length) {
    const result = a.slice();
    for (let i = 0; i < b.length; i++) {
      if (a[i] === b[i]) result[i] = c[i];
      else if (c[i] !== b[i] && a[i] !== c[i]) return;
    }
    return result.join("\n");
  }
  function span(next: string[]) {
    let start = 0,
      tail = 0;
    while (start < Math.min(b.length, next.length) && next[start] === b[start])
      start++;
    while (
      tail < Math.min(b.length, next.length) - start &&
      b.at(-1 - tail) === next.at(-1 - tail)
    )
      tail++;
    return {
      start,
      end: b.length - tail,
      lines: next.slice(start, next.length - tail),
    };
  }
  const [first, last] = [span(a), span(c)].sort((x, y) => x.start - y.start);
  if (first.end > last.start || first.start === last.start) return;
  return [
    ...b.slice(0, first.start),
    ...first.lines,
    ...b.slice(first.end, last.start),
    ...last.lines,
    ...b.slice(last.end),
  ].join("\n");
}
