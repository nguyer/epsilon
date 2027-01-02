export {
  reconcileTimings,
  withReconciledTimings,
} from "./reconcile-timings.js";
import {
  maxConfidencePreviewLines,
  type OutputThemeOverrides,
  type SlideOutput,
} from "./outputs.js";
export * from "./outputs.js";
import { cmgFonts } from "./cmg-fonts.js";
import { z } from "zod";
export const mediaReference = z
  .object({ id: z.string().uuid(), kind: z.enum(["image", "video"]) })
  .strict();
export type MediaReference = z.infer<typeof mediaReference>;
export const watermarkCorners = [
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
] as const;
export const watermarkInput = z
  .object({
    image: mediaReference.extend({ kind: z.literal("image") }),
    corner: z.enum(watermarkCorners).default("bottom-right"),
    opacity: z.number().int().min(0).max(100).default(65),
    size: z.number().int().min(1).max(50).default(15),
    inset: z.number().int().min(0).max(25).default(4),
  })
  .strict();
export type Watermark = z.infer<typeof watermarkInput>;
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
export type MediaAssetReference = {
  id: string;
  kind: SlideMedia["kind"] | "audio";
};
export const slideAudioInput = z.discriminatedUnion("source", [
  z.object({ source: z.literal("media"), id: z.uuid() }).strict(),
  z
    .object({
      source: z.literal("songs"),
      songId: z.uuid(),
      arrangementId: z.uuid(),
      trackId: z.union([z.uuid(), z.string().regex(/^multitrack:[A-G][b#]?$/)]),
    })
    .strict(),
]);
export type SlideAudio = z.infer<typeof slideAudioInput>;
export const maxAudioTracks = 30;
const seconds = z.number().int().min(1).max(86400);
const slideReference = z.string().min(1).max(100);
const slideTimingInput = z
  .object({
    advanceSeconds: seconds.optional(),
    watermark: z.enum(["show", "clear"]).optional(),
    videoEnd: z.enum(["hold", "advance", "black"]).optional(),
    countdown: z
      .object({
        mode: z.enum(["duration", "service"]),
        seconds,
        advance: z.boolean(),
        above: z.string().max(2000).optional(),
        below: z.string().max(2000).optional(),
        style: z.lazy(() => countdownStyleInput).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type SlideTiming = z.infer<typeof slideTimingInput>;
export type CountdownPresentation = Pick<
  NonNullable<SlideTiming["countdown"]>,
  "above" | "below" | "style"
>;
export type SlideAutomation = {
  videoStartedAt?: number;
  at?: number;
  videoEnd?: "advance" | "black";
  loop?: { position: number; length: number };
};
export type AutomationReason = "timer" | "video" | "exit-loop";
export type SlideTarget =
  { itemId: string; slideId: string } | { itemId?: string; blank: boolean };
export const slideAudioActionsInput = z
  .object({
    playlist: z.array(slideAudioInput).max(maxAudioTracks).default([]),
    loop: z.boolean().optional(),
    timing: z
      .object({
        slides: z
          .record(slideReference, slideTimingInput)
          .refine((slides) => Object.keys(slides).length <= 500),
        loop: z
          .object({ first: slideReference, last: slideReference, seconds })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
    startSlideId: z.string().min(1).max(100).optional(),
    stopSlideId: z.string().min(1).max(100).optional(),
    fadeSeconds: z.number().min(0).max(30).default(0),
    sourceHash: z.string().max(100).optional(),
  })
  .strict()
  .refine(
    (data) => !data.startSlideId || data.startSlideId !== data.stopSlideId,
    "Choose different slides for start and stop.",
  );
export type SlideAudioActions = z.infer<typeof slideAudioActionsInput>;
export function audioActionsFor(item: DeckItem): SlideAudioActions {
  return (
    item.audioActions ?? {
      playlist: item.audio ? [item.audio] : [],
      fadeSeconds: 0,
    }
  );
}
export function audioActionOnSlide(
  item: DeckItem,
  slideId: string | null,
): "start" | "stop" | null {
  const actions = audioActionsFor(item);
  if (
    !slideId ||
    (item.kind === "song" && actions.sourceHash !== item.sourceHash) ||
    !item.slides.some((slide) => slide.id === slideId)
  )
    return null;
  return actions.stopSlideId === slideId
    ? "stop"
    : actions.startSlideId === slideId
      ? "start"
      : null;
}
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
export const slideFontSizeRange = { min: 24, max: 200 } as const;
export const slideTextMarginRange = { min: 0, max: 40, default: 8 } as const;
const slideTextMargin = z
  .number()
  .int()
  .min(slideTextMarginRange.min)
  .max(slideTextMarginRange.max)
  .default(slideTextMarginRange.default);
export const slideWidth = 1280;
export const slideHeight = 720;
export const slideBoxInput = z
  .object({
    x: z.number().min(0).max(slideWidth),
    y: z.number().min(0).max(slideHeight),
    width: z.number().positive().max(slideWidth),
    height: z.number().positive().max(slideHeight),
  })
  .strict()
  .refine(
    ({ x, y, width, height }) =>
      x + width <= slideWidth + 0.000001 &&
      y + height <= slideHeight + 0.000001,
    "The box must fit on the slide.",
  );
export type SlideBox = z.infer<typeof slideBoxInput>;
export const fullSlideBox: SlideBox = {
  x: 0,
  y: 0,
  width: slideWidth,
  height: slideHeight,
};

const styleSchema = z
  .object({
    linesPerSlide: z.number().int().min(1).max(8).default(4),
    contentTransition: transitionType.default("fade-through"),
    contentTransitionMs: transitionMs.default(500),
    backgroundTransition: transitionType.default("fade"),
    backgroundTransitionMs: transitionMs.default(1000),
    fontSize: z
      .number()
      .int()
      .min(slideFontSizeRange.min)
      .max(slideFontSizeRange.max)
      .default(56),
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
    verticalAlign: z.enum(["top", "center", "bottom"]).default("center"),
    textMarginHorizontal: slideTextMargin,
    textMarginVertical: slideTextMargin,
    textBox: slideBoxInput.optional(),
    lyricBoxes: z
      .record(z.string().regex(/^\d+:\d+$/), slideBoxInput)
      .optional(),
    foreground: z
      .string()
      .regex(/^#[0-9a-f]{6}$/i)
      .default("#ffffff"),
    background: z
      .string()
      .regex(/^#[0-9a-f]{6}$/i)
      .default("#101820"),
    backgroundMedia: mediaReference.optional(),
    watermark: watermarkInput.optional(),
  })
  .strict();
const countdownStyleInput = z
  .object({
    font: slideFontInput.optional(),
    fontSize: styleSchema.shape.fontSize.removeDefault().optional(),
    fontWeight: styleSchema.shape.fontWeight.removeDefault().optional(),
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    foreground: styleSchema.shape.foreground.removeDefault().optional(),
  })
  .strict();
export const styleInput = z.preprocess((value) => {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const { breaks: _legacy, ...data } = value as Record<string, unknown>;
    if (data.fontWeight === undefined && typeof data.bold === "boolean")
      return { ...data, fontWeight: data.bold ? 700 : 400 };
    return data;
  }
  return value;
}, styleSchema);
export type SlideStyle = z.infer<typeof styleInput>;
export function countdownTextStyle(
  style: SlideStyle,
  countdown: CountdownPresentation,
): SlideStyle {
  return {
    ...style,
    font: "cmg-mono-digits",
    fontWeight: 700,
    ...countdown.style,
  };
}
export const defaultStyle = styleInput.parse({});
export function slideTextMargins(
  style: Partial<
    Pick<SlideStyle, "textMarginHorizontal" | "textMarginVertical">
  >,
) {
  return {
    horizontal: style.textMarginHorizontal ?? slideTextMarginRange.default,
    vertical: style.textMarginVertical ?? slideTextMarginRange.default,
  };
}
export function slideTextBox(style: SlideStyle): SlideBox {
  if (style.textBox) return style.textBox;
  const { horizontal, vertical } = slideTextMargins(style);
  const x = (slideWidth * horizontal) / 100;
  const y = (slideHeight * vertical) / 100;
  return { x, y, width: slideWidth - 2 * x, height: slideHeight - 2 * y };
}
export const lyricBoxKey = (start: number, end: number) => `${start}:${end}`;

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
  .omit({ lyricBoxes: true })
  .strict();
export type ThemeAppearance = z.infer<typeof themeAppearanceInput>;
export const appearanceKeys = Object.keys(
  themeAppearanceInput.shape,
) as (keyof ThemeAppearance)[];
export type ThemeOverrides = Omit<
  Partial<ThemeAppearance>,
  "backgroundMedia" | "watermark" | "textBox"
> & {
  backgroundMedia?: MediaReference | null;
  watermark?: Watermark | null;
  textBox?: SlideBox | null;
};
export const themeOverridesInput = z
  .record(z.string(), z.unknown())
  .superRefine((data, ctx) => {
    for (const [key, value] of Object.entries(data)) {
      if (
        (key === "backgroundMedia" ||
          key === "watermark" ||
          key === "textBox") &&
        value === null
      )
        continue;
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
  const { lyricBoxes, ...appearance } = style;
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
  if (appearance.watermark === null) delete appearance.watermark;
  if (appearance.textBox === null) delete appearance.textBox;
  return styleInput.parse({
    ...appearance,
    ...(local.lyricBoxes && { lyricBoxes: local.lyricBoxes }),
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
        (key === "backgroundMedia" ||
          key === "watermark" ||
          key === "textBox") &&
        next[key] === undefined
          ? null
          : next[key];
  return changed as ThemeOverrides;
}
export type ChordAt = { column: number; chord: string };
export type ConfidenceLine = { text: string; chords: ChordAt[] };
export type ConfidenceState = {
  reference?: string;
  countdownAt?: number | null;
  countdownLabels?: Pick<CountdownPresentation, "above" | "below">;
  lines: ConfidenceLine[];
  nextLine: string;
  nextChords?: ChordAt[];
  nextLines?: ConfidenceLine[];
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

export function projectionSource(
  chart: string | null | undefined,
  lines: LyricLine[],
) {
  return (
    (lines.some(
      (line) =>
        !line.text ||
        /^(?:verso|estrofa|coro|pre[- ]?coro|puente|interludio|refrain|refrán|estribillo|instrumental|final)(?:\s|$)/iu.test(
          line.section,
        ),
    )
      ? "projection-v2\n"
      : "") + (chart ?? "")
  );
}
export function lyricLines(chart: string) {
  const { sourceRows, ...projection } = chartLyrics(chart);
  return projection;
}
export function chartLyrics(chart: string): {
  sourceRows: number[];
  lines: LyricLine[];
  sectionHeaders: Record<number, string>;
  warnings: string[];
} {
  const sourceRows: number[] = [],
    origins: number[] = [];
  let row = -1;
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
    source = row,
  ) => {
    candidates.push({
      ...line,
      section: label,
      index: candidates.length,
      boundary,
    });
    groups.push(group);
    origins.push(source);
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
    row++;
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
            add(line, line.section, origins[line.index]);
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
    sourceRows.push(origins[i]);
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
  return {
    sourceRows,
    lines,
    sectionHeaders,
    warnings: [...new Set(warnings)],
  };
}
// Line-indexed boxes and actions remain valid across wording corrections.
export function sameLyricLayout(before: LyricLine[], after: LyricLine[]) {
  return (
    before.length === after.length &&
    before.every(
      (line, i) =>
        line.section === after[i].section &&
        line.boundary === after[i].boundary &&
        !!line.text === !!after[i].text,
    )
  );
}
export function lyricSlides(lines: LyricLine[], style: SlideStyle) {
  const result: {
    id: string;
    section: string;
    text: string;
    start: number;
    end: number;
    bounds?: SlideBox;
  }[] = [];
  let group: LyricLine[] = [];
  const flush = () => {
    if (group.length) {
      const bounds =
        style.lyricBoxes?.[
          lyricBoxKey(group[0].index, group[group.length - 1].index)
        ];
      result.push({
        id: `lyrics:${group[0].index}`,
        ...(bounds && { bounds }),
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
    audio: slideAudioInput.optional(),
    slides: z
      .array(
        z
          .object({
            id: z.string().uuid(),
            text: z.string().max(2000),
            reference: z.string().max(250).optional(),
            bounds: slideBoxInput.optional(),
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
  reference?: string;
  bounds?: SlideBox;
  section: string;
  start?: number;
  end?: number;
};
export type DeckItem = {
  albumArtVersion?: string | null;
  serviceDefaultThemeId?: string;
  theme?: ThemeBinding;
  themeBase?: ThemeAppearance;
  themeStamp?: string;
  id: string;
  title: string;
  kind: string;
  arrangementId: string | null;
  songId?: string | null;
  scheduledKey?: string | null;
  audio?: SlideAudio;
  audioActions?: SlideAudioActions;
  audioRevision?: number;
  outputThemeOverrides?: OutputThemeOverrides;
  outputThemeRevision?: number;
  sourceHash: string;
  lines: LyricLine[];
  warnings: string[];
  record: RecordState;
  slides: Slide[];
  style: SlideStyle;
};
export type BackgroundTransition = Pick<
  SlideStyle,
  "backgroundTransition" | "backgroundTransitionMs"
>;
type OutputWatermark = {
  watermark?: Watermark;
  watermarkTransition?: BackgroundTransition;
};
export type OutputState = OutputWatermark & {
  fromCharts?: boolean;
  // Keep the cue identity stable when the receiving device adjusts its clock.
  timing?: {
    id: number;
    at: number;
    sharedVideo?: boolean;
    backgrounds: Record<string, number>;
  };
  outputThemeOverrides?: Record<string, ThemeAppearance>;
  outputWatermarks?: Record<string, OutputWatermark>;
  countdownAt?: number | null;
  countdown?: CountdownPresentation;
  automation?: SlideAutomation;
  media?: SlideMedia;
  itemId: string | null;
  slideId: string | null;
  text: string;
  reference?: string;
  bounds?: SlideBox;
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
  room: Room,
  previous: OutputState,
  cue: { blank: boolean; itemId?: string },
  restoreAt = Date.now(),
): OutputState {
  let frame = previous;
  if (!cue.blank && previous.blank) {
    const item = room.items.find(({ id }) => id === previous.itemId);
    const slide = item?.slides.find(({ id }) => id === previous.slideId);
    if (item && slide) {
      frame = outputForSlide(room, item, slide, previous, restoreAt);
      // Restoring the screen resumes the previous overlay without re-running its cue.
      frame.watermark = previous.watermark;
      frame.watermarkTransition = previous.watermarkTransition;
      frame.outputWatermarks = previous.outputWatermarks;
    }
  }
  const style =
    room.items.find(({ id }) => id === (cue.itemId ?? frame.itemId))?.style ??
    frame.style;
  const {
    contentTransition,
    contentTransitionMs,
    backgroundTransition,
    backgroundTransitionMs,
  } = style;
  return {
    ...frame,
    blank: cue.blank,
    timing: cue.blank ? cueTiming(Date.now()) : frame.timing,
    automation: cue.blank ? undefined : frame.automation,
    blackoutTransition: {
      contentTransition,
      contentTransitionMs,
      backgroundTransition,
      backgroundTransitionMs,
    },
  };
}
export type TrackTimings = {
  arrangementId: string;
  musicalKey: string;
  trackId: string;
  markers: { ms: number; line: number; text: string }[];
};

export type Room = {
  trackTimings?: TrackTimings[];
  outputs?: SlideOutput[];
  outputThemes?: Record<string, ThemeAppearance>;
  service: {
    isTemplate?: boolean;
    serviceTypeId?: string | null;
    serviceTypeName?: string;
    serviceDate?: string | null;
    id: string;
    title: string;
    revision: number;
    archivedAt: string | null;
    startsAt?: number;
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
function centeredDash(width: number) {
  return "-".padStart(Math.ceil(width / 2)).padEnd(width);
}
/** Align chord rows and mark mid-word changes without changing the underlying lyrics. */
export function confidenceRows(line: ConfidenceLine) {
  const chars = Array.from(
      line.text || " ".repeat(Math.max(0, ...line.chords.map((c) => c.column))),
    ),
    groups = new Map<number, string[]>();
  for (const chord of line.chords) {
    if (!chord.chord) continue;
    const col = Math.max(0, Math.min(chars.length, chord.column));
    groups.set(col, [...(groups.get(col) ?? []), chord.chord]);
  }
  const positions = [...groups.keys()].sort((a, b) => a - b);
  if (!positions.length) return { text: line.text, chords: "" };
  const letter = /[\p{L}\p{M}]/u;
  const firstLyric = chars.findIndex((char) => /\S/u.test(char));
  let text = chars.slice(0, positions[0]).join(""),
    chords = " ".repeat(positions[0]),
    previousPadding = 0;
  for (const [index, column] of positions.entries()) {
    const end = positions[index + 1] ?? chars.length;
    const labels = groups.get(column)!;
    const label = labels.join(" ");
    const labelWidth = Array.from(label).length;
    // Leave the entire pickup chord above blank space, even for long labels.
    const pickupPadding =
      column < firstLyric && firstLyric < end
        ? Math.max(0, labelWidth - (firstLyric - column))
        : 0;
    const insideWord =
      column > 0 &&
      column < chars.length &&
      letter.test(chars[column - 1]) &&
      letter.test(chars[column]);
    // Reserve the earlier chords' columns for the held syllable. The final
    // chord stays above the next lyric, even if a dash marks the gap before it.
    let gap = " ".repeat(previousPadding);
    if (insideWord && labels.length > 1)
      gap = labels
        .slice(0, -1)
        .map((chord, index) =>
          centeredDash(
            Array.from(chord).length + 1 + (index === 0 ? previousPadding : 0),
          ),
        )
        .join("");
    else if (insideWord && previousPadding) gap = centeredDash(previousPadding);
    text += gap + " ".repeat(pickupPadding) + chars.slice(column, end).join("");
    const lyricWidth =
      end - column + pickupPadding + gap.length - previousPadding;
    const width = Math.max(
      lyricWidth,
      labelWidth + (index < positions.length - 1 ? 1 : 0),
    );
    previousPadding = width - lyricWidth;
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
function confidenceLinesForSlide(
  item: DeckItem,
  slide: DeckItem["slides"][number],
) {
  return item.kind === "song" &&
    slide.start !== undefined &&
    slide.end !== undefined
    ? item.lines.slice(slide.start, slide.end + 1).map(confidenceLyric)
    : slide.text.split("\n").map((text) => ({ text, chords: [] }));
}

function confidencePreview(lines: ConfidenceLine[]) {
  return {
    nextLines: lines.slice(0, maxConfidencePreviewLines),
    nextLine: lines[0]?.text ?? "",
    nextChords: lines[0]?.chords ?? [],
  };
}

export function nextConfidencePreview(
  items: DeckItem[],
  itemId: string | null,
  slideId: string | null,
) {
  const itemIndex = items.findIndex((item) => item.id === itemId);
  const item = items[itemIndex];
  const index = item?.slides.findIndex((slide) => slide.id === slideId) ?? -1;
  if (!item || index < 0) return confidencePreview([]);
  const nextInItem = item.slides[index + 1];
  if (nextInItem)
    return confidencePreview(confidenceLinesForSlide(item, nextInItem));
  const nextItem = items
    .slice(itemIndex + 1)
    .find((entry) => entry.slides.length);
  return confidencePreview(
    nextItem ? confidenceLinesForSlide(nextItem, nextItem.slides[0]) : [],
  );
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
    lines: confidenceLinesForSlide(item, slide),
    ...nextConfidencePreview(items, itemId, slideId),
    itemStartedAt:
      started && Number.isFinite(Date.parse(started)) ? started : now,
  };
}
export function confidenceOutput(output: OutputState): ConfidenceState {
  const confidence = output.confidence ?? {
    lines: output.text
      ? output.text.split("\n").map((text) => ({ text, chords: [] }))
      : [],
    nextLine: "",
    itemStartedAt: null,
  };
  const visible =
    !output.blank && output.reference
      ? { ...confidence, reference: output.reference }
      : confidence;
  return !output.blank && output.countdownAt !== undefined
    ? {
        ...visible,
        countdownAt: output.countdownAt,
        countdownLabels: output.countdown && {
          above: output.countdown.above,
          below: output.countdown.below,
        },
      }
    : visible;
}

export function countdownText(at: number | null, now: number) {
  if (at === null) return "--:--";
  const seconds = Math.max(0, Math.ceil((at - now) / 1000));
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60];
  if (seconds >= 3600) parts.unshift(Math.floor(seconds / 3600));
  return parts.map((part) => String(part).padStart(2, "0")).join(":");
}

export function itemTiming(item: DeckItem) {
  const actions = audioActionsFor(item);
  if (item.kind !== "song" || actions.sourceHash === item.sourceHash)
    return actions.timing;
}

export function loopRange(item: DeckItem) {
  const loop = itemTiming(item)?.loop;
  if (!loop) return;
  const first = item.slides.findIndex(({ id }) => id === loop.first);
  const last = item.slides.findIndex(({ id }) => id === loop.last);
  if (first >= 0 && last >= first)
    return { first, last, seconds: loop.seconds };
}

export function itemOutputThemes(
  overrides: OutputThemeOverrides | undefined,
  themes: Room["outputThemes"],
): OutputState["outputThemeOverrides"] {
  if (!overrides || !themes) return;
  const entries = Object.entries(overrides).flatMap(([outputId, themeId]) => {
    const theme = themes[themeId];
    return theme ? [[outputId, theme] as const] : [];
  });
  return entries.length ? Object.fromEntries(entries) : undefined;
}

function advanceWatermark(
  previous: OutputWatermark,
  cue: SlideTiming["watermark"],
  style: ThemeAppearance,
  customOutput = false,
): OutputWatermark {
  const shown = previous.watermark;
  const requested = cue === "show" ? style.watermark : undefined;
  const watermark =
    cue === "clear" || (customOutput && cue === "show" && !requested)
      ? undefined
      : requested && requested.image.id !== shown?.image.id
        ? requested
        : shown;
  if (watermark === shown) return previous;
  return {
    ...(watermark && { watermark }),
    watermarkTransition: {
      backgroundTransition: style.backgroundTransition,
      backgroundTransitionMs: style.backgroundTransitionMs,
    },
  };
}

function cueTiming(now: number): NonNullable<OutputState["timing"]> {
  return { id: now, at: now, backgrounds: {} };
}
export function outputForSlide(
  room: Room,
  item: DeckItem,
  slide: Slide,
  previous: OutputState,
  now = Date.now(),
): OutputState {
  const timing = itemTiming(item)?.slides[slide.id];
  const range = loopRange(item);
  const index = item.slides.findIndex(({ id }) => id === slide.id);
  const loop =
    range && index >= range.first && index <= range.last
      ? {
          position: index - range.first + 1,
          length: range.last - range.first + 1,
        }
      : undefined;
  const countdown = timing?.countdown;
  const countdownAt = countdown
    ? countdown.mode === "duration"
      ? now + countdown.seconds * 1000
      : (room.service.startsAt ?? null)
    : undefined;
  const laterItems = room.items.slice(
    room.items.findIndex(({ id }) => id === item.id) + 1,
  );
  const hasNext =
    !!loop ||
    index < item.slides.length - 1 ||
    laterItems.some((entry) => entry.slides.length > 0);
  const videoEnd =
    slide.media?.kind === "video" &&
    (timing?.videoEnd === "black" ||
      (timing?.videoEnd === "advance" && hasNext))
      ? timing.videoEnd
      : undefined;
  const seconds = timing?.advanceSeconds ?? (loop ? range?.seconds : undefined);
  const at = !hasNext
    ? undefined
    : countdown
      ? countdown.advance && countdownAt != null
        ? Math.max(now + 1000, countdownAt)
        : undefined
      : videoEnd || seconds === undefined
        ? undefined
        : now + seconds * 1000;
  const confidence = confidenceForSlide(
    room.items,
    item.id,
    slide.id,
    previous,
    new Date(now).toISOString(),
  );
  if (
    range &&
    loop &&
    index === range.last &&
    (at !== undefined || videoEnd === "advance")
  ) {
    const first = item.slides[range.first];
    Object.assign(
      confidence,
      confidencePreview(confidenceLinesForSlide(item, first)),
    );
  }
  const watermarkCue = timing?.watermark;
  const itemWatermark = advanceWatermark(
    {
      ...(previous.watermark && { watermark: previous.watermark }),
      ...(previous.watermarkTransition && {
        watermarkTransition: previous.watermarkTransition,
      }),
    },
    watermarkCue,
    item.style,
  );
  const outputThemeOverrides = itemOutputThemes(
    item.outputThemeOverrides,
    room.outputThemes,
  );
  const outputWatermarks =
    room.outputs && (watermarkCue || previous.outputWatermarks)
      ? Object.fromEntries(
          room.outputs.flatMap((output) => {
            if (output.kind !== "audience") return [];
            const outputTheme =
              (outputThemeOverrides &&
              Object.hasOwn(outputThemeOverrides, output.id)
                ? outputThemeOverrides[output.id]
                : undefined) ??
              (output.themeId
                ? room.outputThemes?.[output.themeId]
                : undefined);
            const held =
              previous.outputWatermarks &&
              Object.hasOwn(previous.outputWatermarks, output.id)
                ? previous.outputWatermarks[output.id]
                : output.themeId ||
                    (previous.outputThemeOverrides &&
                      Object.hasOwn(previous.outputThemeOverrides, output.id))
                  ? {}
                  : {
                      watermark: previous.watermark,
                      watermarkTransition: previous.watermarkTransition,
                    };
            return [
              [
                output.id,
                advanceWatermark(
                  held,
                  watermarkCue,
                  outputTheme ?? item.style,
                  !!outputTheme,
                ),
              ] as const,
            ];
          }),
        )
      : undefined;
  const cue = cueTiming(now);
  if (slide.media?.kind !== "video") {
    // A continuous background keeps its phase across lyric changes, even
    // when only a secondary live output uses that video.
    const retain = (media?: SlideStyle["backgroundMedia"]) => {
      if (media?.kind === "video")
        cue.backgrounds[media.id] =
          previous.timing?.backgrounds[media.id] ?? now;
    };
    retain(item.style.backgroundMedia);
    for (const output of room.outputs ?? []) {
      if (output.kind !== "audience" || output.chromaKey) continue;
      const theme =
        outputThemeOverrides?.[output.id] ??
        (output.themeId ? room.outputThemes?.[output.themeId] : undefined);
      retain(theme?.backgroundMedia);
    }
  }
  return {
    timing: cue,
    itemId: item.id,
    ...(outputThemeOverrides && { outputThemeOverrides }),
    ...(outputWatermarks && { outputWatermarks }),
    slideId: slide.id,
    ...itemWatermark,
    text: slide.text,
    ...(slide.reference && { reference: slide.reference }),
    ...(slide.bounds && { bounds: slide.bounds }),
    media: slide.media,
    style: item.style,
    blank: false,
    ...(countdown && countdownAt !== undefined
      ? {
          countdownAt,
          countdown: {
            above: countdown.above,
            below: countdown.below,
            style: countdown.style,
          },
        }
      : {}),
    ...(at !== undefined || videoEnd || loop
      ? {
          automation: {
            at,
            videoEnd,
            loop,
            ...(videoEnd ? { videoStartedAt: now } : {}),
          },
        }
      : {}),
    confidence,
  };
}

export function automationTarget(
  room: Room,
  output: OutputState,
  reason: AutomationReason,
  now = Date.now(),
): SlideTarget | undefined {
  const action = output.automation;
  if (
    !action ||
    output.blank ||
    room.service.archivedAt ||
    room.service.isTemplate
  )
    return;
  const index = room.items.findIndex(({ id }) => id === output.itemId);
  const item = room.items[index];
  const position =
    item?.slides.findIndex(({ id }) => id === output.slideId) ?? -1;
  if (!item || position < 0) return;
  const range = loopRange(item);
  const loop =
    action.loop && range && position >= range.first && position <= range.last
      ? range
      : undefined;
  if (reason === "exit-loop" && !loop) return;
  if (reason === "timer" && (action.at === undefined || action.at > now))
    return;
  if (reason === "video") {
    if (item.slides[position].media?.kind !== "video" || !action.videoEnd)
      return;
    if (action.videoEnd === "black") return { blank: true, itemId: item.id };
  }
  const next =
    reason === "exit-loop" && loop
      ? loop.last + 1
      : loop && loop.last === position
        ? loop.first
        : position + 1;
  const slide = item.slides[next];
  if (slide) return { itemId: item.id, slideId: slide.id };
  const nextItem = room.items
    .slice(index + 1)
    .find((entry) => entry.slides.length);
  if (nextItem) return { itemId: nextItem.id, slideId: nextItem.slides[0].id };
  if (reason === "exit-loop") return { blank: true, itemId: item.id };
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
  "The chart changed. Review slide formatting.";

// Presentation resources only: no editable text, chords, or private service metadata.
export type SlideResources = {
  id: string;
  style: SlideStyle;
  media: SlideMedia[];
  countdownFonts?: Pick<
    SlideStyle,
    "font" | "bold" | "fontWeight" | "italic"
  >[];
}[];
export function slideResources(items: DeckItem[]): SlideResources {
  return items.map((item) => {
    const timing = itemTiming(item);
    const countdownFonts = item.slides.flatMap(({ id }) => {
      const timer = timing?.slides[id]?.countdown;
      if (!timer?.style) return [];
      const { font, bold, fontWeight, italic } = countdownTextStyle(
        item.style,
        timer,
      );
      return [{ font, bold, fontWeight, italic }];
    });
    return {
      id: item.id,
      style: item.style,
      ...(countdownFonts.length ? { countdownFonts } : {}),
      media: [
        ...new Map(
          [
            item.style.backgroundMedia,
            item.style.watermark?.image,
            ...item.slides.map((s) => s.media),
          ]
            .filter((m): m is SlideMedia => !!m)
            .map((m) => [m.id, m]),
        ).values(),
      ],
    };
  });
}

export const slidesDisplayPreferences = z.strictObject({
  accentColor: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .nullable(),
});
export type SlidesDisplayPreferences = z.infer<typeof slidesDisplayPreferences>;
