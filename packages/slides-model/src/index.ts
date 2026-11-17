import { z } from "zod";
export const styleInput = z
  .object({
    linesPerSlide: z.number().int().min(1).max(8).default(4),
    fontSize: z.number().int().min(24).max(100).default(56),
    align: z.enum(["left", "center"]).default("center"),
    foreground: z
      .string()
      .regex(/^#[0-9a-f]{6}$/i)
      .default("#ffffff"),
    background: z
      .string()
      .regex(/^#[0-9a-f]{6}$/i)
      .default("#101820"),
    breaks: z.array(z.number().int().min(1).max(10000)).max(1000).default([]),
  })
  .strict();
export type SlideStyle = z.infer<typeof styleInput>;
export const defaultStyle = styleInput.parse({});
export type LyricLine = {
  text: string;
  section: string;
  index: number;
  boundary: boolean;
};
export function lyricLines(chart: string): {
  lines: LyricLine[];
  warnings: string[];
} {
  const lines: LyricLine[] = [],
    warnings: string[] = [];
  let section = "Lyrics",
    boundary = true,
    ignored = "",
    chorus: LyricLine[] = [],
    chorusStart = -1;
  const aliases: Record<string, string> = {
    soc: "start_of_chorus",
    eoc: "end_of_chorus",
    sov: "start_of_verse",
    eov: "end_of_verse",
    sob: "start_of_bridge",
    eob: "end_of_bridge",
    sot: "start_of_tab",
    eot: "end_of_tab",
    sog: "start_of_grid",
    eog: "end_of_grid",
  };
  const add = (text: string, label = section) => {
    lines.push({ text, section: label, index: lines.length, boundary });
    boundary = false;
  };
  for (const original of chart.split(/\r?\n/)) {
    const raw = original.trim();
    if (!raw) {
      boundary = true;
      continue;
    }
    if (raw.startsWith("#")) continue;
    const directive = /^\{([^:}]+)(?::\s*(.*))?\}$/.exec(raw);
    if (directive) {
      let name = directive[1].trim().toLowerCase();
      name = aliases[name] ?? name;
      if (name.startsWith("start_of_")) {
        const kind = name.slice(9);
        boundary = true;
        section = directive[2] || kind.replaceAll("_", " ");
        if (["tab", "grid", "abc", "ly", "svg"].includes(kind)) ignored = kind;
        if (kind === "chorus") chorusStart = lines.length;
        continue;
      }
      if (name.startsWith("end_of_")) {
        if (name === "end_of_chorus" && chorusStart >= 0) {
          chorus = lines.slice(chorusStart);
          chorusStart = -1;
        }
        ignored = "";
        boundary = true;
        continue;
      }
      if (name === "chorus") {
        boundary = true;
        if (chorus.length)
          for (const line of chorus) add(line.text, line.section);
        else warnings.push("A chorus repeat has no preceding chorus block.");
        boundary = true;
        continue;
      }
      if (
        ["comment", "c", "comment_italic", "ci", "comment_box", "cb"].includes(
          name,
        )
      ) {
        boundary = true;
        section = directive[2] || section;
        continue;
      }
      if (
        ![
          "title",
          "t",
          "subtitle",
          "st",
          "artist",
          "composer",
          "lyricist",
          "copyright",
          "album",
          "year",
          "key",
          "k",
          "capo",
          "tempo",
          "time",
          "duration",
          "define",
          "chord",
          "no_grid",
          "no_chords",
          "columns",
          "column_break",
          "new_page",
        ].includes(name)
      )
        warnings.push(`Directive {${name}} is omitted from projection.`);
      continue;
    }
    if (ignored) continue;
    // Also recognize section labels already used by this library's charts.
    const label =
      /^\[(intro|verse(?:\s+\d+)?|chorus(?:\s+\d+)?|bridge|outro|interlude|pre[- ]?chorus|tag|ending|solo)\]$/i.exec(
        raw,
      );
    if (label) {
      section = label[1];
      boundary = true;
      continue;
    }
    const text = raw
      .replace(/\[[^\]]*\]/g, "")
      .replace(/<[^>]*>/g, "")
      .trim();
    if (text) add(text); // Chord-only lines never become audience slides.
  }
  if (!lines.length)
    warnings.push(
      "No lyrics found in this arrangement's ChordPro chart. Update the chart in the music library.",
    );
  return { lines, warnings: [...new Set(warnings)] };
}
export function lyricSlides(lines: LyricLine[], style: SlideStyle) {
  const result: {
    id: string;
    section: string;
    text: string;
    start: number;
    end: number;
  }[] = [];
  let group: LyricLine[] = [];
  const flush = () => {
    if (group.length) {
      result.push({
        id: `lyrics:${group[0].index}`,
        section: group[0].section,
        text: group.map((l) => l.text).join("\n"),
        start: group[0].index,
        end: group[group.length - 1].index,
      });
      group = [];
    }
  };
  for (const line of lines) {
    if (
      line.boundary ||
      style.breaks.includes(line.index) ||
      group.length >= style.linesPerSlide
    )
      flush();
    group.push(line);
  }
  flush();
  return result;
}
export const customInput = z
  .object({
    slides: z
      .array(
        z
          .object({
            id: z.string().uuid(),
            title: z.string().max(120),
            text: z.string().max(2000),
          })
          .strict(),
      )
      .max(50),
    style: styleInput,
  })
  .strict();
export type CustomSlides = z.infer<typeof customInput>;
export type RecordState = {
  key: string;
  revision: number;
  data: unknown;
  updatedBy: string;
  updatedAt: string;
};
export type Slide = {
  id: string;
  text: string;
  section: string;
  start?: number;
  end?: number;
};
export type DeckItem = {
  id: string;
  title: string;
  kind: string;
  arrangementId: string | null;
  sourceHash: string;
  lines: LyricLine[];
  warnings: string[];
  record: RecordState;
  slides: Slide[];
  style: SlideStyle;
};
export type OutputState = {
  itemId: string | null;
  slideId: string | null;
  text: string;
  style: SlideStyle;
  blank: boolean;
};
export type Room = {
  service: {
    id: string;
    title: string;
    revision: number;
    archivedAt: string | null;
  };
  items: DeckItem[];
  live: RecordState;
  peers: {
    clientId: string;
    name: string;
    target: string;
    draft: string;
    seen: number;
  }[];
};
