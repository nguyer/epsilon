import { z } from "zod";
export const mediaReference = z
  .object({ id: z.string().uuid(), kind: z.enum(["image", "video"]) })
  .strict();
export type MediaReference = z.infer<typeof mediaReference>;
export const mediaUrl = (media: MediaReference) =>
  `/api/media/assets/${media.id}/content`;
export const slideFonts = {
  barlow: { label: "Barlow", family: "Barlow, Arial, sans-serif" },
  arial: { label: "Arial", family: "Arial, Helvetica, sans-serif" },
  verdana: { label: "Verdana", family: "Verdana, Geneva, sans-serif" },
  trebuchet: {
    label: "Trebuchet MS",
    family: '"Trebuchet MS", Arial, sans-serif',
  },
  georgia: { label: "Georgia", family: 'Georgia, "Times New Roman", serif' },
  times: {
    label: "Times New Roman",
    family: '"Times New Roman", Times, serif',
  },
  monospace: {
    label: "Monospace",
    family: 'ui-monospace, "Courier New", monospace',
  },
} as const;
const styleSchema = z
  .object({
    linesPerSlide: z.number().int().min(1).max(8).default(4),
    fontSize: z.number().int().min(24).max(100).default(56),
    font: z
      .enum([
        "barlow",
        "arial",
        "verdana",
        "trebuchet",
        "georgia",
        "times",
        "monospace",
      ])
      .default("barlow"),
    allCaps: z.boolean().default(false),
    bold: z.boolean().default(false),
    fontWeight: z.number().int().min(100).max(900).multipleOf(100).default(500),
    italic: z.boolean().default(false),
    lineHeight: z.number().min(0.8).max(2.5).default(1.25),
    shadowAngle: z.number().min(0).max(360).default(45),
    shadowOffset: z.number().min(0).max(30).default(4),
    shadowBlur: z.number().min(0).max(30).default(4),
    dropShadow: z.boolean().default(false),
    textOutline: z.boolean().default(false),
    outlineColor: z
      .string()
      .regex(/^#[0-9a-f]{6}$/i)
      .default("#000000"),
    outlineWidth: z.number().min(1).max(6).default(2),
    textBackground: z
      .string()
      .regex(/^#[0-9a-f]{6}$/i)
      .default("#000000"),
    textBackgroundOpacity: z.number().min(0).max(1).default(0),
    align: z.enum(["left", "center"]).default("center"),
    foreground: z
      .string()
      .regex(/^#[0-9a-f]{6}$/i)
      .default("#ffffff"),
    background: z
      .string()
      .regex(/^#[0-9a-f]{6}$/i)
      .default("#101820"),
    backgroundMedia: mediaReference.optional(),
    breaks: z.array(z.number().int().min(1).max(10000)).max(1000).default([]),
  })
  .strict();
export const styleInput = z.preprocess((value) => {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const data = value as Record<string, unknown>;
    if (data.fontWeight === undefined && typeof data.bold === "boolean")
      return { ...data, fontWeight: data.bold ? 700 : 400 };
  }
  return value;
}, styleSchema);
export type SlideStyle = z.infer<typeof styleInput>;
export const defaultStyle = styleInput.parse({});
export function resolvedFontWeight(style: Partial<SlideStyle>) {
  return (
    style.fontWeight ??
    (style.bold === undefined ? 500 : style.bold ? 700 : 400)
  );
}
export const fontWeights = [
  { value: 100, label: "Thin" },
  { value: 200, label: "Extra Light" },
  { value: 300, label: "Light" },
  { value: 400, label: "Regular" },
  { value: 500, label: "Medium" },
  { value: 600, label: "Semi Bold" },
  { value: 700, label: "Bold" },
  { value: 800, label: "Extra Bold" },
  { value: 900, label: "Black" },
];
export const themeAppearanceInput = styleSchema
  .omit({ linesPerSlide: true, breaks: true })
  .strict();
export type ThemeAppearance = z.infer<typeof themeAppearanceInput>;
export const appearanceKeys = Object.keys(
  themeAppearanceInput.shape,
) as (keyof ThemeAppearance)[];
export type ThemeOverrides = Omit<
  Partial<ThemeAppearance>,
  "backgroundMedia"
> & { backgroundMedia?: MediaReference | null };
export const themeOverridesInput = z
  .record(z.string(), z.unknown())
  .superRefine((data, ctx) => {
    for (const [key, value] of Object.entries(data)) {
      if (key === "backgroundMedia" && value === null) continue;
      const schema = themeAppearanceInput.shape[key as keyof ThemeAppearance];
      if (
        !appearanceKeys.includes(key as keyof ThemeAppearance) ||
        !schema.safeParse(value).success
      )
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: "Invalid theme override",
        });
    }
  })
  .transform((data) => data as ThemeOverrides);
export const churchDefaultThemeId = "00000000-0000-4000-8000-000000000001";
export const themeBindingInput = z
  .object({
    themeId: z.string().uuid().nullable(),
    useServiceTypeDefault: z.boolean().optional(),
    overrides: themeOverridesInput,
  })
  .strict()
  .transform((binding) => ({
    ...binding,
    themeId: binding.themeId ?? churchDefaultThemeId,
  }));
export type ThemeBinding = z.infer<typeof themeBindingInput>;
export type SlideTheme = {
  id: string;
  name: string;
  style: ThemeAppearance;
  revision: number;
  updatedBy: string;
  updatedAt: string;
};
export type ThemeCatalog = {
  themes: SlideTheme[];
  defaultThemeId: string;
  revision: number;
};
export function themeAppearance(style: SlideStyle): ThemeAppearance {
  return themeAppearanceInput.parse(styleWithoutLayout(style));
}
function styleWithoutLayout(style: SlideStyle) {
  const { linesPerSlide, breaks, ...appearance } = style;
  return appearance;
}
export function resolveThemeStyle(
  local: SlideStyle,
  binding: ThemeBinding,
  base: ThemeAppearance,
): SlideStyle {
  const appearance = { ...base, ...binding.overrides };
  if (appearance.backgroundMedia === null) delete appearance.backgroundMedia;
  return styleInput.parse({
    ...appearance,
    linesPerSlide: local.linesPerSlide,
    breaks: local.breaks,
  });
}
export function themeChanges(
  previous: SlideStyle,
  next: SlideStyle,
): ThemeOverrides {
  const changed: Record<string, unknown> = {};
  for (const key of appearanceKeys)
    if (JSON.stringify(previous[key]) !== JSON.stringify(next[key]))
      changed[key] =
        key === "backgroundMedia" && next[key] === undefined ? null : next[key];
  return changed as ThemeOverrides;
}
export type ChordAt = { column: number; chord: string };
export type ConfidenceLine = { text: string; chords: ChordAt[] };
export type ConfidenceState = {
  lines: ConfidenceLine[];
  nextLine: string;
  itemStartedAt: string | null;
};
export type LyricLine = {
  text: string;
  section: string;
  index: number;
  boundary: boolean;
  chords?: ChordAt[];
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
  const add = (text: string, label = section, chords: ChordAt[] = []) => {
    lines.push({ text, section: label, index: lines.length, boundary, chords });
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
          for (const line of chorus) add(line.text, line.section, line.chords);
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
    const line = chordLine(raw);
    if (line.text) add(line.text, section, line.chords); // Chord-only lines never become audience slides.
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
            text: z.string().max(2000),
            media: mediaReference.optional(),
          })
          .strict(),
      )
      .max(50),
    style: styleInput,
    theme: themeBindingInput.optional(),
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
  media?: MediaReference;
  id: string;
  text: string;
  section: string;
  start?: number;
  end?: number;
};
export type DeckItem = {
  serviceDefaultThemeId?: string;
  theme?: ThemeBinding;
  themeBase?: ThemeAppearance;
  themeStamp?: string;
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
  media?: MediaReference;
  itemId: string | null;
  slideId: string | null;
  text: string;
  style: SlideStyle;
  blank: boolean;
  confidence?: ConfidenceState;
};
export type Room = {
  service: {
    isTemplate?: boolean;
    serviceTypeId?: string | null;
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

/** Chord columns count visible characters after ChordPro tokens/markup are removed. */
export function chordLine(raw: string): ConfidenceLine {
  let text = "",
    cursor = 0;
  const chords: ChordAt[] = [];
  for (const match of raw.matchAll(/\[[^\]]*\]|<[^>]*>/g)) {
    text += raw.slice(cursor, match.index);
    if (match[0].startsWith("["))
      chords.push({
        column: Array.from(text).length,
        chord: match[0].slice(1, -1),
      });
    cursor = match.index! + match[0].length;
  }
  text += raw.slice(cursor);
  const leading = Array.from(text).length - Array.from(text.trimStart()).length;
  return {
    text: text.trim(),
    chords: chords.map((c) => ({
      ...c,
      column: Math.max(0, c.column - leading),
    })),
  };
}
/** Pad short lyric segments only when needed to keep adjacent chord names readable. */
export function confidenceRows(line: ConfidenceLine) {
  const chars = Array.from(line.text),
    groups = new Map<number, string[]>();
  for (const chord of line.chords) {
    const col = Math.max(0, Math.min(chars.length, chord.column));
    groups.set(col, [...(groups.get(col) ?? []), chord.chord]);
  }
  const positions = [...groups.keys()].sort((a, b) => a - b);
  if (!positions.length) return { text: line.text, chords: "" };
  let text = chars.slice(0, positions[0]).join(""),
    chords = " ".repeat(positions[0]);
  for (const [index, column] of positions.entries()) {
    const lyric = chars
        .slice(column, positions[index + 1] ?? chars.length)
        .join(""),
      label = groups.get(column)!.join(" ");
    const width = Math.max(
      Array.from(lyric).length,
      Array.from(label).length + (index < positions.length - 1 ? 1 : 0),
    );
    text += lyric + " ".repeat(width - Array.from(lyric).length);
    chords += label + " ".repeat(width - Array.from(label).length);
  }
  return { text: text.trimEnd(), chords: chords.trimEnd() };
}
export function nextConfidenceLine(
  items: DeckItem[],
  itemId: string | null,
  slideId: string | null,
) {
  const itemIndex = items.findIndex((item) => item.id === itemId),
    item = items[itemIndex],
    index = item?.slides.findIndex((slide) => slide.id === slideId) ?? -1;
  if (!item || index < 0) return "";
  const next =
    item.slides[index + 1] ??
    items.slice(itemIndex + 1).find((item) => item.slides.length)?.slides[0];
  return next?.text.split("\n")[0] ?? "";
}
export function confidenceForSlide(
  items: DeckItem[],
  itemId: string,
  slideId: string,
  previous: OutputState,
  now = new Date().toISOString(),
): ConfidenceState {
  const itemIndex = items.findIndex((item) => item.id === itemId),
    item = items[itemIndex],
    index = item?.slides.findIndex((slide) => slide.id === slideId) ?? -1,
    slide = item?.slides[index];
  if (!item || !slide) return { lines: [], nextLine: "", itemStartedAt: null };

  const started =
    previous.itemId === itemId ? previous.confidence?.itemStartedAt : null;
  return {
    lines:
      item.kind === "song" &&
      slide.start !== undefined &&
      slide.end !== undefined
        ? item.lines
            .slice(slide.start, slide.end + 1)
            .map((line) => ({ text: line.text, chords: line.chords ?? [] }))
        : slide.text.split("\n").map((text) => ({ text, chords: [] })),
    nextLine: nextConfidenceLine(items, itemId, slideId),
    itemStartedAt:
      started && Number.isFinite(Date.parse(started)) ? started : now,
  };
}
export function confidenceOutput(output: OutputState): ConfidenceState {
  return (
    output.confidence ?? {
      lines: output.text
        ? output.text.split("\n").map((text) => ({ text, chords: [] }))
        : [],
      nextLine: "",
      itemStartedAt: null,
    }
  );
}
export function audienceOutput(output: OutputState): OutputState {
  const { confidence, ...audience } = output;
  return audience;
}

export const songRecordKey = (
  arrangementId: string,
  serviceTypeId?: string | null,
) => `song:${arrangementId}${serviceTypeId ? `:type:${serviceTypeId}` : ""}`;
