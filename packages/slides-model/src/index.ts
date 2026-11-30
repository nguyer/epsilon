import { cmgFonts } from "./cmg-fonts.js";
import { z } from "zod";
export const mediaReference = z
  .object({ id: z.string().uuid(), kind: z.enum(["image", "video"]) })
  .strict();
export type MediaReference = z.infer<typeof mediaReference>;
export const slideMediaReference = z.union([
  mediaReference,
  z
    .object({
      id: z.string().uuid(),
      kind: z.literal("pdf"),
      page: z.number().int().positive(),
    })
    .strict(),
]);
export type SlideMedia = z.infer<typeof slideMediaReference>;
export type MediaAssetReference = Pick<SlideMedia, "id" | "kind">;
export const mediaUrl = (media: Pick<MediaAssetReference, "id">) =>
  `/api/media/assets/${media.id}/content`;
export const mediaThumbnailUrl = (media: Pick<MediaAssetReference, "id">) =>
  `/api/media/assets/${media.id}/thumbnail`;
export const slideFonts = {
  ...cmgFonts,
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
export const defaultSlideFont = "cmg-sans";
export const googleFontFamilyInput = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .&+'()_-]*$/u);
type LocalSlideFont = keyof typeof slideFonts;
export type SlideFont = LocalSlideFont | `google:${string}`;

// Keep legacy theme records and already saved offline presentations usable.
export function normalizeSlideFont(font: unknown): unknown {
  return font === "barlow" ? "google:Barlow" : font;
}
export function googleFontFamily(font: unknown) {
  const normalized = normalizeSlideFont(font);
  if (typeof normalized !== "string" || !normalized.startsWith("google:"))
    return;
  const family = googleFontFamilyInput.safeParse(normalized.slice(7));
  if (family.success) return family.data;
}
export function localSlideFont(font: SlideFont) {
  return Object.hasOwn(slideFonts, font)
    ? slideFonts[font as LocalSlideFont]
    : undefined;
}
export function slideFontName(font: SlideFont) {
  return (
    googleFontFamily(font) ??
    localSlideFont(font)?.label ??
    slideFonts[defaultSlideFont].label
  );
}
export function supportedLocalWeights(
  font: SlideFont,
): readonly number[] | undefined {
  const local = localSlideFont(font);
  return local && "weights" in local ? local.weights : undefined;
}
export function defaultSlideFontWeight(font: SlideFont) {
  const weights = supportedLocalWeights(font);
  return weights?.includes(400) && font !== defaultSlideFont
    ? 400
    : weights?.includes(500)
      ? 500
      : (weights?.[0] ?? 400);
}
const slideFontInput = z.preprocess(
  normalizeSlideFont,
  z.custom<SlideFont>(
    (font) =>
      typeof font === "string" &&
      (Object.hasOwn(slideFonts, font) || !!googleFontFamily(font)),
  ),
);

export const transitionTypes = ["cut", "fade", "fade-through"] as const;
const transitionType = z.enum(transitionTypes);
const transitionMs = z.number().int().min(0).max(5000);
const styleSchema = z
  .object({
    linesPerSlide: z.number().int().min(1).max(8).default(4),
    contentTransition: transitionType.default("fade-through"),
    contentTransitionMs: transitionMs.default(500),
    backgroundTransition: transitionType.default("fade"),
    backgroundTransitionMs: transitionMs.default(1000),
    fontSize: z.number().int().min(24).max(100).default(56),
    font: slideFontInput.default(defaultSlideFont),
    allCaps: z.boolean().default(false),
    bold: z.boolean().default(false),
    fontWeight: z.number().int().min(100).max(900).multipleOf(100).default(500),
    italic: z.boolean().default(false),
    lineHeight: z.number().min(0.8).max(2.5).default(1.25),
    shrinkWithoutWrapping: z.boolean().default(false),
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
export const themeAppearanceInput = styleSchema.omit({ breaks: true }).strict();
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
  .transform(
    (data) =>
      ({
        ...data,
        ...(data.font === undefined
          ? {}
          : { font: normalizeSlideFont(data.font) }),
      }) as ThemeOverrides,
  );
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
  const { breaks, ...appearance } = style;
  return themeAppearanceInput.parse(appearance);
}
export function preserveLegacyLineLimit(
  binding: ThemeBinding,
  storedStyle: Partial<SlideStyle> | undefined,
): ThemeBinding {
  const limit = storedStyle?.linesPerSlide;
  // Earlier theme-linked songs stored this setting directly on the item.
  if (
    storedStyle?.contentTransition !== undefined ||
    binding.overrides.linesPerSlide !== undefined ||
    limit === undefined ||
    limit === defaultStyle.linesPerSlide
  )
    return binding;
  const legacy = styleSchema.shape.linesPerSlide.safeParse(limit);
  return legacy.success
    ? {
        ...binding,
        overrides: { ...binding.overrides, linesPerSlide: legacy.data },
      }
    : binding;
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
  nextChords?: ChordAt[];
  itemStartedAt: string | null;
};
export type LyricLine = {
  text: string;
  section: string;
  index: number;
  boundary: boolean;
  chords?: ChordAt[];
  pickupSpacing?: number;
};
function sectionLabel(argument: string | undefined) {
  if (!argument) return undefined;
  const attribute =
    /^label\s*=\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|(\S+))$/i.exec(
      argument,
    );
  const label = attribute
    ? (attribute[1] ?? attribute[2] ?? attribute[3])
    : argument;
  return label
    .replace(/\\([n"'\\])/g, (_, character) =>
      character === "n" ? "\n" : character,
    )
    .trim();
}

export function lyricLines(chart: string): {
  lines: LyricLine[];
  sectionHeaders: Record<number, string>;
  warnings: string[];
} {
  const candidates: LyricLine[] = [],
    groups: number[] = [],
    headings = new Map<number, string>(),
    warnings: string[] = [];
  let section = "Lyrics",
    boundary = true,
    ignored = "",
    environment = "",
    group = 0,
    chorus: LyricLine[] = [],
    chorusHeading: string | undefined,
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
  const header =
    /^\[(intro|verse|verso|estrofa|chorus|coro|bridge|puente|outro|interlude|interludio|pre[- ]?(?:chorus|coro)|refrain|refrán|estribillo|instrumental|tag|ending|final|solo)(?:\s+(?:\d+|[ivx]+))?\]$/iu;
  const add = (
    line: Pick<LyricLine, "text" | "chords" | "pickupSpacing">,
    label = section,
  ) => {
    candidates.push({
      ...line,
      section: label,
      index: candidates.length,
      boundary,
    });
    groups.push(group);
    boundary = false;
  };
  const finishChorus = () => {
    if (chorusStart >= 0) {
      chorus = candidates.slice(chorusStart);
      chorusHeading = headings.get(groups[chorusStart]);
      chorusStart = -1;
    }
  };
  const begin = (
    label: string,
    isChorus = false,
    heading: string | null = label,
  ) => {
    finishChorus();
    group++;
    if (heading) headings.set(group, heading);
    section = label;
    environment = "";
    boundary = true;
    if (isChorus) chorusStart = candidates.length;
  };
  for (const original of chart.split(/\r?\n/)) {
    const raw = original.trim();
    if (!raw) {
      boundary = true;
      continue;
    }
    if (raw.startsWith("#")) continue;
    const directive = /^\{\s*([^\s:}]+)(?:(?:\s*:\s*|\s+)(.*?))?\s*\}$/.exec(
      raw,
    );
    if (directive) {
      let name = directive[1].trim().toLowerCase();
      name = aliases[name] ?? name;
      if (name.startsWith("start_of_")) {
        const kind = name.slice(9);
        const label = kind.replaceAll("_", " ");
        const explicitLabel = sectionLabel(directive[2]);
        begin(
          explicitLabel || label,
          ["chorus", "coro"].includes(kind),
          explicitLabel || label.charAt(0).toUpperCase() + label.slice(1),
        );
        environment = kind;
        if (["tab", "grid", "abc", "ly", "svg", "textblock"].includes(kind))
          ignored = kind;
        continue;
      }
      if (name.startsWith("end_of_")) {
        if (["end_of_chorus", "end_of_coro"].includes(name)) finishChorus();
        environment = "";
        ignored = "";
        boundary = true;
        group++;
        continue;
      }
      if (ignored) continue;
      if (name === "chorus") {
        finishChorus();
        group++;
        boundary = true;
        if (chorus.length) {
          const heading = sectionLabel(directive[2]) || chorusHeading;
          if (heading) headings.set(group, heading);
          for (const line of chorus) {
            boundary = boundary || line.boundary;
            add(line, line.section);
          }
        } else warnings.push("A chorus repeat has no preceding chorus block.");
        boundary = true;
        group++;
        continue;
      }
      if (
        ["comment", "c", "comment_italic", "ci", "comment_box", "cb"].includes(
          name,
        )
      ) {
        if (environment) {
          boundary = true;
          continue;
        }
        const label = directive[2]?.trim();
        begin(
          directive[2] || section,
          false,
          label && header.test(`[${label}]`) ? label : null,
        );
        continue;
      }
      if (
        [
          "verso",
          "coro",
          "pre-coro",
          "interludio",
          "refrain",
          "instrumental",
        ].includes(name)
      ) {
        begin(name + (directive[2] ? " " + directive[2] : ""), name === "coro");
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
    if (header.test(raw)) {
      const label = raw.slice(1, -1);
      begin(label, /^(?:chorus|coro)(?:\s|$)/iu.test(label));
      continue;
    }
    const line = chordLine(raw);
    const text = line.text.trimStart();
    const notationOnly =
      !!line.chords.length && /^[\s|:/\\.,\-–—()0-9*%]*$/u.test(text);
    if (text || line.chords.length)
      add({
        text: notationOnly ? "" : text,
        chords: line.chords,
        pickupSpacing: !notationOnly
          ? line.text.length - text.length || undefined
          : undefined,
      });
  }
  // A chord-only section is one instrumental slide. Chord-only spacer lines
  // inside a section containing lyrics stay out of the audience lyrics.
  const lyricalGroups = new Set(groups.filter((g, i) => !!candidates[i].text));
  const lines: LyricLine[] = [];
  const sectionHeaders: Record<number, string> = {};
  let previousGroup = -1,
    pendingBoundary = false;
  for (const [i, line] of candidates.entries()) {
    const instrumental = !lyricalGroups.has(groups[i]);
    if (!line.text && !instrumental) {
      pendingBoundary = pendingBoundary || line.boundary;
      continue;
    }
    const newGroup = previousGroup !== groups[i];
    const heading = newGroup ? headings.get(groups[i]) : undefined;
    if (heading) sectionHeaders[lines.length] = heading;
    lines.push({
      ...line,
      index: lines.length,
      boundary:
        newGroup || (!instrumental && (line.boundary || pendingBoundary)),
    });
    previousGroup = groups[i];
    pendingBoundary = false;
  }
  if (!lines.length)
    warnings.push(
      "No lyrics found in this arrangement's ChordPro chart. Update the chart in the music library.",
    );
  return { lines, sectionHeaders, warnings: [...new Set(warnings)] };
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
        text: group.some((l) => l.text)
          ? group.map((l) => l.text).join("\n")
          : "",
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
      (!!line.text && group.length >= style.linesPerSlide) ||
      (group.length > 0 && !!group[0].text !== !!line.text)
    )
      flush();
    group.push(line);
  }
  flush();
  return result;
}
export const maxCustomSlides = 50;
export const customInput = z
  .object({
    slides: z
      .array(
        z
          .object({
            id: z.string().uuid(),
            text: z.string().max(2000),
            media: slideMediaReference.optional(),
          })
          .strict(),
      )
      .max(maxCustomSlides),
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
  media?: SlideMedia;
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
  media?: SlideMedia;
  itemId: string | null;
  slideId: string | null;
  text: string;
  style: SlideStyle;
  blank: boolean;
  blackoutTransition?: Pick<
    SlideStyle,
    | "contentTransition"
    | "contentTransitionMs"
    | "backgroundTransition"
    | "backgroundTransitionMs"
  >;
  confidence?: ConfidenceState;
};

export function blackoutOutput(
  items: DeckItem[],
  previous: OutputState,
  cue: { blank: boolean; itemId?: string },
): OutputState {
  const style =
    items.find(({ id }) => id === (cue.itemId ?? previous.itemId))?.style ??
    previous.style;
  const {
    contentTransition,
    contentTransitionMs,
    backgroundTransition,
    backgroundTransitionMs,
  } = style;
  return {
    ...previous,
    blank: cue.blank,
    blackoutTransition: {
      contentTransition,
      contentTransitionMs,
      backgroundTransition,
      backgroundTransitionMs,
    },
  };
}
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
  const leading = text.trim()
    ? Array.from(text).length - Array.from(text.trimStart()).length
    : 0;
  const trim = Math.min(leading, chords[0]?.column ?? leading);
  return {
    text: " ".repeat(leading - trim) + text.trim(),
    chords: chords.map((c) => ({
      ...c,
      column: Math.max(0, c.column - trim),
    })),
  };
}
/** Pad short lyric segments only when needed to keep adjacent chord names readable. */
export function confidenceRows(line: ConfidenceLine) {
  const chars = Array.from(
      line.text || " ".repeat(Math.max(0, ...line.chords.map((c) => c.column))),
    ),
    groups = new Map<number, string[]>();
  for (const chord of line.chords) {
    const col = Math.max(0, Math.min(chars.length, chord.column));
    groups.set(col, [...(groups.get(col) ?? []), chord.chord]);
  }
  const positions = [...groups.keys()].sort((a, b) => a - b);
  if (!positions.length) return { text: line.text, chords: "" };
  const firstLyric = line.text.search(/\S/u);
  let text = chars.slice(0, positions[0]).join(""),
    chords = " ".repeat(positions[0]);
  for (const [index, column] of positions.entries()) {
    const end = positions[index + 1] ?? chars.length;
    const label = groups.get(column)!.join(" ");
    const labelWidth = Array.from(label).length;
    // Leave the entire pickup chord above blank space, even for long labels.
    const pickupPadding =
      column < firstLyric && firstLyric < end
        ? Math.max(0, labelWidth - (firstLyric - column))
        : 0;
    const lyric = " ".repeat(pickupPadding) + chars.slice(column, end).join("");
    const lyricWidth = end - column + pickupPadding;
    const width = Math.max(
      lyricWidth,
      labelWidth + (index < positions.length - 1 ? 1 : 0),
    );
    text += lyric + " ".repeat(width - lyricWidth);
    chords += label + " ".repeat(width - labelWidth);
  }
  return { text: text.trimEnd(), chords: chords.trimEnd() };
}
function confidenceLyric(line: LyricLine): ConfidenceLine {
  return {
    text: " ".repeat(line.pickupSpacing ?? 0) + line.text,
    chords: line.chords ?? [],
  };
}
export function nextConfidenceCue(
  items: DeckItem[],
  itemId: string | null,
  slideId: string | null,
): ConfidenceLine {
  const itemIndex = items.findIndex((item) => item.id === itemId),
    item = items[itemIndex],
    index = item?.slides.findIndex((slide) => slide.id === slideId) ?? -1;
  if (!item || index < 0) return { text: "", chords: [] };
  const nextItem = item.slides[index + 1]
      ? item
      : items.slice(itemIndex + 1).find((i) => i.slides.length),
    next = nextItem === item ? item.slides[index + 1] : nextItem?.slides[0];
  if (!next) return { text: "", chords: [] };
  const source =
    nextItem?.kind === "song" && next.start !== undefined
      ? nextItem.lines[next.start]
      : undefined;
  return source
    ? confidenceLyric(source)
    : { text: next.text.split("\n")[0] ?? "", chords: [] };
}
export function nextConfidenceLine(
  items: DeckItem[],
  itemId: string | null,
  slideId: string | null,
) {
  return nextConfidenceCue(items, itemId, slideId).text;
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
  const next = nextConfidenceCue(items, itemId, slideId);
  return {
    lines:
      item.kind === "song" &&
      slide.start !== undefined &&
      slide.end !== undefined
        ? item.lines.slice(slide.start, slide.end + 1).map(confidenceLyric)
        : slide.text.split("\n").map((text) => ({ text, chords: [] })),
    nextLine: next.text,
    nextChords: next.chords,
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

export const chartChangedWarning =
  "The chart changed or its slide structure was updated. Saved custom breaks are suspended; review and save formatting again.";

// Presentation resources only: no editable text, chords, or private service metadata.
export type SlideResources = {
  id: string;
  style: SlideStyle;
  media: SlideMedia[];
}[];
export function slideResources(items: DeckItem[]): SlideResources {
  return items.map((item) => ({
    id: item.id,
    style: item.style,
    media: [
      ...new Map(
        [item.style.backgroundMedia, ...item.slides.map((s) => s.media)]
          .filter((m): m is SlideMedia => !!m)
          .map((m) => [m.id, m]),
      ).values(),
    ],
  }));
}
