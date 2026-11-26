export type LyricStanza = { text: string; heading?: string };

type LyricLine = { text: string; startsStanza: boolean; heading?: string };

const baseHeading = (heading: string) => heading.replace(/\s+\d+$/, "");

function findRepeat(lines: LyricLine[], start: number) {
  const heading = lines[start].heading;
  let best: { length: number; count: number } | undefined;
  for (let length = 1; start + 2 * length <= lines.length; length++) {
    if (length > 1 && lines[start + length - 1].heading) break;
    let count = 1;
    while (start + (count + 1) * length <= lines.length) {
      const next = start + count * length;
      if (
        length === 1 &&
        lines[next].startsStanza &&
        (!lines[start].startsStanza ||
          !lines[start + 1].startsStanza ||
          lines[next + 1]?.startsStanza === false)
      )
        break;
      const nextHeading = lines[next].heading;
      if (
        nextHeading &&
        (!heading ||
          baseHeading(heading) !== baseHeading(nextHeading) ||
          lines[next + length]?.startsStanza === false)
      )
        break;
      let offset = 0;
      while (
        offset < length &&
        lines[start + offset].text === lines[next + offset].text &&
        (offset === 0 ||
          (!lines[next + offset].heading &&
            lines[start + offset].startsStanza ===
              lines[next + offset].startsStanza))
      ) {
        offset++;
      }
      if (offset !== length) break;
      count++;
    }
    // Prefer the repeat that consumes the most text, then the shortest unit.
    if (count > 1 && (!best || length * count > best.length * best.count)) {
      best = { length, count };
      if (start + length * count === lines.length) break;
    }
  }
  return best;
}

function condenseLines(lines: LyricLine[]): LyricLine[] {
  const result: LyricLine[] = [];
  let separateNext = false;
  for (let start = 0; start < lines.length;) {
    const first = lines[start];
    const repeat = findRepeat(lines, start);
    const block = repeat
      ? condenseLines(lines.slice(start, start + repeat.length))
      : [{ ...first }];
    const next = start + (repeat ? repeat.length * repeat.count : 1);
    if (separateNext) block[0].startsStanza = true;
    separateNext = false;
    if (repeat) {
      const { length, count } = repeat;
      const copies = Array.from(
        { length: count },
        (_, i) => lines[start + i * length],
      );
      if (
        first.heading &&
        copies.some(({ heading }) => heading && heading !== first.heading)
      )
        block[0].heading = baseHeading(first.heading);

      const marker = `(${count}x)`;
      const wholeStanzas =
        length > 1 &&
        copies.every(({ startsStanza }) => startsStanza) &&
        (next === lines.length || lines[next].startsStanza);
      if (wholeStanzas) block.push({ text: marker, startsStanza: false });
      else {
        block[block.length - 1].text += ` ${marker}`;
        separateNext = length > 1;
      }
    }
    for (const line of block) result.push(line);
    start = next;
  }
  return result;
}

export function condenseLyrics(stanzas: LyricStanza[]): LyricStanza[] {
  const lines = stanzas.flatMap(({ text, heading }) =>
    text.split("\n").map((text, i) => ({
      text,
      startsStanza: i === 0,
      heading: i === 0 ? heading : undefined,
    })),
  );
  const result: LyricStanza[] = [];
  for (const { text, heading, startsStanza } of condenseLines(lines)) {
    const last = result.at(-1);
    if (!last || startsStanza) result.push({ text, heading });
    else last.text += "\n" + text;
  }
  return result;
}
