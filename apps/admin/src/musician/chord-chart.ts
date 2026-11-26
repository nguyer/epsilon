import { t as tr } from "../i18n";
import { capoLine } from "./capo";
import { chordLine, confidenceRows } from "@church/slides-model";
import { wrapConfidenceRowWithOffsets } from "../slides/confidence-layout";
export type ChartRow = {
  kind: "section" | "note" | "line" | "space" | "column" | "page";
  text: string;
  chords?: string;
};
type ChartLayoutRow = ChartRow & {
  source: number;
  start?: number;
  end?: number;
};
const sectionHeader =
  /^\[(intro|verse|verso|estrofa|chorus|coro|bridge|puente|outro|interlude|interludio|pre[- ]?(?:chorus|coro)|refrain|refrán|estribillo|instrumental|tag|ending|final|solo)(?:\s+(?:\d+|[ivx]+))?\]$/iu;
export function parseChart(
  chart: string,
  capo = 0,
  key = "",
  lyricsOnly = false,
): ChartRow[] {
  const rows: ChartRow[] = [];
  let chorusStart = -1,
    chorus: ChartRow[] = [],
    tab = false;
  const aliases: Record<string, string> = {
    soc: "start_of_chorus",
    eoc: "end_of_chorus",
    sov: "start_of_verse",
    eov: "end_of_verse",
    sob: "start_of_bridge",
    eob: "end_of_bridge",
    sot: "start_of_tab",
    eot: "end_of_tab",
    c: "comment",
    ci: "comment",
    cb: "comment",
    comment_italic: "comment",
    comment_box: "comment",
    np: "new_page",
    colb: "column_break",
  };
  for (const original of chart.split(/\r?\n/)) {
    const raw = original.trim();
    if (!raw) {
      if (rows.length && rows.at(-1)?.kind !== "space")
        rows.push({ kind: "space", text: "" });
      continue;
    }
    if (raw.startsWith("#")) continue;
    const directive = /^\{([^:}]+)(?::\s*(.*))?\}$/.exec(raw);
    if (directive) {
      const name =
          aliases[directive[1].trim().toLowerCase()] ??
          directive[1].trim().toLowerCase(),
        value = directive[2]?.trim();
      if (name.startsWith("start_of_")) {
        const section = name.slice(9).replaceAll("_", " ");
        if (name === "start_of_chorus") chorusStart = rows.length;
        tab = name === "start_of_tab" || name === "start_of_grid";
        rows.push({
          kind: "section",
          text: value || tr(section[0].toUpperCase() + section.slice(1)),
        });
      } else if (name.startsWith("end_of_")) {
        if (name === "end_of_chorus" && chorusStart >= 0) {
          chorus = rows.slice(chorusStart);
          chorusStart = -1;
        }
        tab = false;
      } else if (name === "chorus") {
        if (chorusStart >= 0) chorus = rows.slice(chorusStart);
        if (chorus.length) rows.push(...chorus.map((row) => ({ ...row })));
        else rows.push({ kind: "note", text: value || tr("Chorus") });
      } else if (name === "comment")
        rows.push({ kind: "note", text: value || "" });
      else if (
        [
          "verso",
          "coro",
          "pre-coro",
          "interludio",
          "refrain",
          "instrumental",
        ].includes(name)
      )
        rows.push({ kind: "section", text: name + (value ? " " + value : "") });
      else if (name === "new_page" || name === "column_break")
        rows.push({ kind: name === "new_page" ? "page" : "column", text: "" });
      continue;
    }
    if (sectionHeader.test(raw)) {
      rows.push({ kind: "section", text: raw.slice(1, -1) });
      continue;
    }
    const paired = tab
      ? { text: original, chords: "" }
      : lyricsOnly
        ? { text: chordLine(original).text, chords: "" }
        : confidenceRows(
            chordLine(capoLine(original, capo, key), {
              preservePickupSpacing: true,
            }),
          );
    rows.push({ kind: "line", ...paired });
  }
  while (rows.at(-1)?.kind === "space") rows.pop();
  return rows.length
    ? rows
    : [
        {
          kind: "note",
          text: tr("No ChordPro chart has been added to this arrangement."),
        },
      ];
}
export function layoutChart(
  chart: string,
  width: number,
  height: number,
  capo = 0,
  key = "",
  lyricsOnly = false,
) {
  const font = 18,
    padding = 20,
    gap = 20,
    header = 54;
  const columns = Math.max(
    1,
    Math.min(
      3,
      Math.floor((Math.max(1, width) - padding * 2 + gap) / (340 + gap)),
    ),
  );
  const columnWidth = Math.max(
    1,
    (width - padding * 2 - gap * (columns - 1)) / columns,
  );
  const chars = Math.max(8, Math.floor(columnWidth / (font * 0.61)));
  const capacity = (firstPage: boolean) =>
    Math.max(font * 2.5, height - padding * 2 - (firstPage ? header : 0));
  const rowHeight = (row: ChartRow) =>
    row.kind === "space"
      ? 10
      : row.kind === "section"
        ? 36
        : row.kind === "note"
          ? 28
          : ((row.text ? 1 : 0) + (row.chords ? 1 : 0) || 1) * font * 1.25 + 6;
  const rows = parseChart(chart, capo, key, lyricsOnly).flatMap(
    (row, source): ChartLayoutRow[] => {
      if (row.kind === "space" || row.kind === "page" || row.kind === "column")
        return [{ ...row, source }];
      return wrapConfidenceRowWithOffsets(
        { text: row.text, chords: row.chords ?? "" },
        chars,
      ).map((part) => ({ ...row, ...part, source }));
    },
  );
  const pages: ChartLayoutRow[][][] = [[[]]];
  let used = 0;
  const current = () => pages.at(-1)!.at(-1)!;
  function advance(page = false) {
    if (page || pages.at(-1)!.length === columns) pages.push([[]]);
    else pages.at(-1)!.push([]);
    used = 0;
  }
  for (const [i, row] of rows.entries()) {
    if (row.kind === "page" || row.kind === "column") {
      if (current().length) advance(row.kind === "page");
      continue;
    }
    const required =
      rowHeight(row) +
      (row.kind === "section" && rows[i + 1] ? rowHeight(rows[i + 1]) : 0);
    if (current().length && used + required > capacity(pages.length === 1))
      advance();
    if (!current().length && row.kind === "space") continue;
    current().push(row);
    used += rowHeight(row);
  }
  const chartRows: { start: number; page: number }[][] = [
    [{ start: 0, page: 0 }],
  ];
  pages.forEach((columns, page) => {
    for (const column of columns)
      for (const row of column) {
        if (row.start === undefined) continue;
        (chartRows[row.source + 1] ??= []).push({ start: row.start, page });
      }
  });
  return {
    pages,
    chartRows,
    columns,
    font,
    padding,
    gap,
    header,
    signature: `columns-v3:${Math.round(width / 8)}:${Math.round(height / 8)}:${columns}:${chars}:capo-${capo}:lyrics-${lyricsOnly}`,
  };
}
