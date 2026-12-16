import {
  musicalKeyInput,
  musicalKeyLabel,
  type ArrangementInput,
  type MusicalKey,
} from "@church/music-model";

export type PdfSongRun = {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  font?: string;
  // Optional character advances for proportional text runs.
  advances?: number[];
};
export type PdfAccidental = { x: number; y: number; text: string };
export type PdfSongPage = {
  width: number;
  runs: PdfSongRun[];
  accidentals?: PdfAccidental[];
};

const chord =
  /^[A-G](?:[#b♯♭])?(?:(?:maj|min|dim|aug|sus|add|omit|no|m|M|Δ|°|ø|\+|-|\d|[#b♯♭]|\([^()\s]+\)))*(?:\/[A-G](?:[#b♯♭])?)?$/u;
const section =
  /^(intro|verse|verso|estrofa|chorus|coro|bridge|puente|outro|interlude|interludio|pre[- ]?(?:chorus|coro)|refrain|refrán|estribillo|instrumental|tag|ending|final|solo)(?:\s+(\d+|[ivx]+))?\s*:?$/iu;
const notation = /^[\s|:–—*%·]+$/u;
const normalizeAccidentals = (value: string) =>
  value.replaceAll("♯", "#").replaceAll("♭", "b");

function rowsFor(runs: PdfSongRun[]) {
  const rows: PdfSongRun[][] = [];
  for (const run of [...runs].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const row = rows.at(-1);
    if (row && Math.abs(run.y - row[0].y) <= Math.max(2, row[0].height * 0.35))
      row.push(run);
    else rows.push([run]);
  }
  return rows.map((row) => row.sort((a, b) => a.x - b.x));
}

function rowText(row: PdfSongRun[], joinSyllables = false) {
  let text = "";
  const positions: { x: number; offset: number }[] = [];
  let right = -Infinity;
  for (const run of row) {
    const joinsWord =
      joinSyllables &&
      /\p{L}\s*-\s*$/u.test(text) &&
      /^\s*\p{L}/u.test(run.text);
    if (joinsWord) text = text.replace(/\s*-\s*$/u, "");
    else if (text && run.x - right > run.height * 0.16 && !/\s$/u.test(text))
      text += " ";
    const characters = Array.from(run.text);
    if (joinSyllables && run.text.trim() === "-") {
      text = text.trimEnd() + "-";
      continue;
    }
    for (const [index, character] of characters.entries()) {
      if (!/\s/u.test(character) && !(joinSyllables && character === "-"))
        positions.push({
          x:
            run.x +
            (run.advances?.[index] ?? (run.width * index) / characters.length),
          offset: text.length,
        });
      text += character;
    }
    right = Math.max(right, run.x + run.width);
  }
  if (joinSyllables) text = text.replace(/\s*-\s*$/u, "");
  return { text, positions, right };
}

function chordTokens(row: PdfSongRun[]) {
  const tokens = row.flatMap((run) =>
    [...run.text.matchAll(/[^\s|]+/gu)].map((token) => ({
      text: normalizeAccidentals(token[0].replace(/^[|:]+|[|:]+$/gu, "")),
      x:
        run.x +
        (run.advances?.[Array.from(run.text.slice(0, token.index)).length] ??
          (run.width * token.index) / run.text.length),
    })),
  );
  const symbols = tokens.filter(({ text }) => chord.test(text));
  return symbols.length &&
    tokens.every(({ text }) => !text || chord.test(text) || notation.test(text))
    ? symbols
    : [];
}

function pageRows(page: PdfSongPage) {
  const rows = rowsFor(page.runs);
  // A true column gutter repeats on lyric rows across the page.
  const lyricRows = rows.filter((row) => !chordTokens(row).length);
  const candidates = lyricRows.flatMap((row) =>
    row.slice(1).flatMap((run, index) => {
      const left = row[index];
      const end = left.x + left.width;
      return run.x - end > Math.max(24, run.height * 3)
        ? [(end + run.x) / 2]
        : [];
    }),
  );
  const gutter = candidates.find(
    (x) =>
      x > page.width * 0.28 &&
      x < page.width * 0.72 &&
      lyricRows.filter(
        (row) =>
          row.some((run) => run.x + run.width < x - 8) &&
          row.some((run) => run.x > x + 8) &&
          !row.some((run) => run.x <= x && run.x + run.width >= x),
      ).length >= 2,
  );
  if (gutter === undefined) return rows;
  return [
    ...rows
      .map((row) => row.filter((run) => run.x < gutter))
      .filter((row) => row.length),
    ...rows
      .map((row) => row.filter((run) => run.x >= gutter))
      .filter((row) => row.length),
  ];
}

function pairChords(
  row: PdfSongRun[],
  tokens: { text: string; x: number }[],
  joinSyllables = false,
) {
  const { text, positions, right } = rowText(row, joinSyllables);
  const insertions = new Map<number, string>();
  const pickup = [];
  for (const token of tokens) {
    if (positions.length && token.x < positions[0].x - row[0].height * 0.65) {
      pickup.push(`[${token.text}]`);
      continue;
    }
    const nearest = positions.reduce<(typeof positions)[number] | undefined>(
      (best, position) =>
        !best || Math.abs(position.x - token.x) < Math.abs(best.x - token.x)
          ? position
          : best,
      undefined,
    );
    const offset =
      token.x >= right ? text.trimEnd().length : (nearest?.offset ?? 0);
    insertions.set(offset, (insertions.get(offset) ?? "") + `[${token.text}]`);
  }
  const lyrics = text.trimEnd();
  let result = pickup.length ? pickup.join(" ") + " " : "";
  for (let index = 0; index <= lyrics.length; index++) {
    result += (insertions.get(index) ?? "") + (lyrics[index] ?? "");
  }
  return result.trim();
}

type ImportedChartLine = string | { heading: string };

function knownSectionHeading(text: string) {
  const match = section.exec(text.replace(/^\[|\]$/gu, ""));
  return match && [match[1], match[2]].filter(Boolean).join(" ");
}

function writeChordPro(lines: ImportedChartLine[]) {
  const output: string[] = [];
  let sectionType: string | undefined;
  for (const line of lines) {
    if (typeof line === "string") {
      output.push(line);
      continue;
    }
    if (sectionType) output.push(`{end_of_${sectionType}}`);
    if (output.length) output.push("");
    const name = section.exec(line.heading)?.[1].toLowerCase();
    if (name && ["verse", "verso", "estrofa"].includes(name))
      sectionType = "verse";
    else if (name && ["chorus", "coro"].includes(name)) sectionType = "chorus";
    else if (name && ["bridge", "puente"].includes(name))
      sectionType = "bridge";
    else sectionType = "section";
    output.push(`{start_of_${sectionType}: ${line.heading}}`);
  }
  if (sectionType) output.push(`{end_of_${sectionType}}`);
  return output.join("\n").trim();
}

export type PdfSongDraft = {
  title: string;
  author: string;
  ccli: string;
  musicalKey: MusicalKey | "";
  bpm: number | null;
  timeSignature: ArrangementInput["timeSignature"];
  chart: string;
  hasChords: boolean;
  skippedPages: number;
};

function applyPdfMetadata(draft: PdfSongDraft, text: string) {
  const key =
    /(?:^|[\s|])(?:key|tonalidad|tono)\s*:\s*([A-G][#b♯♭]?)(?=[\s|]|$)/iu.exec(
      text,
    );
  const tempo =
    /(?:\b(?:tempo|bpm)\s*:\s*(\d{2,3})\b|\b(\d{2,3})\s*bpm\b)/iu.exec(text);
  const meter =
    /(?:^|[\s|])(?:meter|time(?: signature)?|comp[aá]s)\s*:\s*(2\/4|3\/4|4\/4|6\/8|9\/8|12\/8)(?=[\s|]|$)/iu.exec(
      text,
    );
  if (key) {
    const parsed = musicalKeyInput.safeParse(
      normalizeAccidentals(key[1][0].toUpperCase() + key[1].slice(1)),
    );
    if (parsed.success && !draft.musicalKey)
      draft.musicalKey = musicalKeyLabel(parsed.data);
  }
  if (tempo && !draft.bpm) {
    const bpm = Number(tempo[1] || tempo[2]);
    if (bpm >= 20 && bpm <= 300) draft.bpm = bpm;
  }
  if (meter) draft.timeSignature = meter[1] as PdfSongDraft["timeSignature"];
  return Boolean(key || tempo || meter);
}

export function createPdfSongDraft(
  pages: PdfSongPage[],
  filename: string,
): PdfSongDraft {
  const draft: PdfSongDraft = {
    title: filename
      .replace(/\.pdf$/iu, "")
      .trim()
      .slice(0, 200),
    author: "",
    ccli: "",
    musicalKey: "",
    bpm: null,
    timeSignature: "4/4",
    chart: "",
    hasChords: false,
    skippedPages: 0,
  };
  if (pages[0] && isSecuenciasPage(pages[0]))
    return readSecuencias(pages, draft);
  const lines: ImportedChartLine[] = [];
  let foundTitle = false;
  for (const [pageIndex, page] of pages.entries()) {
    const rows = pageRows(page);
    if (!rows.length) draft.skippedPages++;
    for (let index = 0; index < rows.length; index++) {
      const row = rows[index];
      const text = rowText(row).text.trim();
      const next = rows[index + 1];
      if (
        !text ||
        /^(?:(?:page|página)\s+)?\d+\s*(?:[/ofde]+\s*\d+)?$/iu.test(text)
      )
        continue;
      const hasMetadata = applyPdfMetadata(draft, text);
      const metadata =
        /^(title|t[ií]tulo|artist|artista|author|autor|ccli)\s*[:#]\s*(.+)$/iu.exec(
          text,
        );
      if (metadata) {
        const heading = metadata[1].toLowerCase();
        if (/^t/iu.test(heading)) {
          draft.title = metadata[2].slice(0, 200);
          foundTitle = true;
        } else if (heading === "ccli") draft.ccli = metadata[2].slice(0, 40);
        else draft.author = metadata[2].slice(0, 200);
        continue;
      }
      if (
        /^(?:key|tonalidad|tono|tempo|bpm|meter|time(?: signature)?|comp[aá]s)\s*:/iu.test(
          text,
        ) &&
        hasMetadata
      )
        continue;
      const heading = knownSectionHeading(text);
      if (heading) {
        lines.push({ heading });
        continue;
      }
      const symbols = chordTokens(row);
      if (symbols.length) {
        draft.hasChords = true;
        const nextText = next && rowText(next).text.trim();
        const gap = next ? next[0].y - row[0].y : 0;
        if (
          next &&
          nextText &&
          gap > 0 &&
          gap <= Math.max(row[0].height, next[0].height) * 2.3 &&
          !knownSectionHeading(nextText) &&
          !chordTokens(next).length
        ) {
          lines.push(pairChords(next, symbols));
          index++;
        } else lines.push(symbols.map(({ text }) => `[${text}]`).join(" "));
        continue;
      }
      if (
        !foundTitle &&
        pageIndex === 0 &&
        index === 0 &&
        next &&
        row[0].height > next[0].height * 1.25
      ) {
        draft.title = text.slice(0, 200);
        foundTitle = true;
      } else if (
        /^(?:copyright\b|©|\(?\s*(?:x\s*\d+|\d+\s*x)\s*\)?$)/iu.test(text)
      ) {
        lines.push(`{comment: ${text.replace(/[{}]/gu, "")}}`);
      } else lines.push(text);
    }
  }
  draft.chart = writeChordPro(lines);
  return draft;
}

const providerKey = /^(tono|tonalidad|key)\s*:/iu;
const providerTempo = /^(tempo|bpm)\s*:/iu;
const providerPage = /^(página|page)\s*:/iu;

export function isSecuenciasPage({ runs, width }: PdfSongPage) {
  const right = runs.filter((run) => run.x > width * 0.6);
  return (
    right.some(({ text }) => providerKey.test(text.trim())) &&
    right.some(({ text }) => providerTempo.test(text.trim())) &&
    right.some(({ text }) => providerPage.test(text.trim())) &&
    runs.some(({ text }) => section.test(text.trim()))
  );
}

function readSecuencias(pages: PdfSongPage[], draft: PdfSongDraft) {
  const first = pages[0];
  const metadata = first.runs.find(
    ({ text, x }) => x > first.width * 0.6 && providerKey.test(text.trim()),
  )!;
  const titleRows = rowsFor(
    first.runs.filter(
      (run) => run.x < first.width * 0.55 && run.y < metadata.y - 2,
    ),
  );
  const title = titleRows.map((row) => rowText(row).text.trim()).join(" ");
  if (title) draft.title = title.slice(0, 200);
  const header = first.runs.filter((run) => Math.abs(run.y - metadata.y) < 2);
  draft.author = rowText(header.filter((run) => run.x < first.width * 0.55))
    .text.trim()
    .slice(0, 200);
  applyPdfMetadata(draft, rowText(header).text);
  const lines: ImportedChartLine[] = [];
  // The named header, lyrics, chords, and performance notes have distinct
  // sizes in this export. Use the metadata type size to account for scaling.
  const size = metadata.height;
  for (const [pageIndex, page] of pages.entries()) {
    if (!page.runs.length) {
      draft.skippedPages++;
      continue;
    }
    const headings = page.runs.filter(
      (run) =>
        run.height >= size * 1.37 &&
        run.height <= size * 1.56 &&
        run.y > metadata.y + 25 &&
        run.font === metadata.font &&
        /^[\p{Lu}\d][\p{Lu}\d\s'’\-]+$/u.test(run.text.trim()),
    );
    const headingRuns = new Set(headings);
    const rightHeading = headings
      .filter((run) => run.x > page.width * 0.5)
      .sort((a, b) => a.x - b.x)[0];
    const gutter = rightHeading ? rightHeading.x - size * 2.5 : Infinity;
    const earliest = Math.min(...headings.map((run) => run.y));
    const top = pageIndex === 0 ? earliest - 2 : metadata.y + size * 2.7;
    const runs = page.runs.filter(
      (run) => run.y >= top && run.height >= size * 0.94,
    );
    for (const column of [
      runs.filter((r) => r.x < gutter),
      runs.filter((r) => r.x >= gutter),
    ]) {
      if (!column.length) continue;
      const notes = new Set(
        column.filter(
          (run) =>
            run.font !== metadata.font &&
            run.height > size * 1.16 &&
            run.height < size * 1.28,
        ),
      );
      const body = column.filter(
        (run) => run.height >= size * 1.28 || notes.has(run),
      );
      const superscripts = column.filter(
        (run) =>
          run.font === metadata.font &&
          run.height < size * 1.15 &&
          /^[\da-z#♯♭()+-]+$/iu.test(run.text.trim()),
      );
      const rows = rowsFor(body);
      for (let index = 0; index < rows.length; index++) {
        const row = rows[index];
        const label = row.find((run) => headingRuns.has(run))?.text.trim();
        if (label) {
          lines.push({ heading: label });
          continue;
        }
        const chordRuns = row.filter(
          (run) => run.font === metadata.font && !notes.has(run),
        );
        const tokens = secuenciasChords(
          chordRuns,
          superscripts,
          page.accidentals ?? [],
        );
        if (tokens.length) {
          draft.hasChords = true;
          const next = rows[index + 1];
          const gap = next && next[0].y - row[0].y;
          if (
            next &&
            gap &&
            gap < row[0].height * 1.12 &&
            next.every((run) => run.font !== metadata.font && !notes.has(run))
          ) {
            lines.push(pairChords(next, tokens, true));
            index++;
          } else lines.push(tokens.map(({ text }) => `[${text}]`).join(" "));
          continue;
        }
        const isNote =
          row.every((run) => notes.has(run)) || chordRuns.length > 0;
        const text = rowText(row, !isNote).text.trim();
        if (!text) continue;
        if (isNote) lines.push(`{c: ${text.replace(/[{}]/gu, "")}}`);
        else lines.push(text);
      }
    }
  }
  draft.chart = writeChordPro(lines);
  return draft;
}

function secuenciasChords(
  row: PdfSongRun[],
  superscripts: PdfSongRun[],
  accidentals: PdfAccidental[],
) {
  return row.flatMap((run, index) => {
    const right = run.x + run.width;
    const nextX = row[index + 1]?.x ?? Infinity;
    const marks = accidentals.filter(
      (mark) =>
        Math.abs(mark.y - run.y) < run.height * 0.15 &&
        mark.x > run.x + run.height * 0.26 &&
        mark.x <= right + run.height * 0.32 &&
        mark.x < nextX,
    );
    let text = normalizeAccidentals(run.text.trim());
    for (const { x, text: accidental } of marks) {
      const slash = text.indexOf("/");
      const gap = text.search(/\s/u);
      if (gap >= 0 && x < right - run.height * 0.38)
        text = text.slice(0, gap) + accidental + text.slice(gap).trimStart();
      else if (slash >= 0) text += accidental;
      else if (/^[A-G]/u.test(text) && !/^[A-G][#b]/u.test(text))
        text = text[0] + accidental + text.slice(1);
    }
    const extension = superscripts
      .filter(
        (item) =>
          item.y < run.y &&
          run.y - item.y < run.height * 0.35 &&
          item.x > run.x &&
          item.x < nextX &&
          item.x <= right + run.height * 0.52,
      )
      .map((item) => item.text.trim())
      .join("");
    text = text.replace(/\s+/gu, "");
    if (extension) {
      const slash = text.indexOf("/");
      text =
        slash >= 0
          ? text.slice(0, slash) + extension + text.slice(slash)
          : text + extension;
    }
    if (chord.test(text)) return [{ text, x: run.x }];
    return chordTokens([run]);
  });
}
