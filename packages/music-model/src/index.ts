import { z } from "zod";
export const keys = [
  "C",
  "C#",
  "Db",
  "D",
  "D#",
  "Eb",
  "E",
  "F",
  "F#",
  "Gb",
  "G",
  "G#",
  "Ab",
  "A",
  "A#",
  "Bb",
  "B",
] as const;
export const musicalKeyInput = z.enum(keys);
export type MusicalKey = z.infer<typeof musicalKeyInput>;

const equivalentKeyLabels: Partial<Record<string, MusicalKey>> = {
  "C#": "Db",
  "D#": "Eb",
  Gb: "F#",
  "A#": "Bb",
};

export function musicalKeyLabel<Key extends string>(key: Key) {
  return equivalentKeyLabels[key] ?? key;
}

export const selectableKeys = keys.filter(
  (key) => musicalKeyLabel(key) === key,
);

export const libraryTagName = z
  .string()
  .transform((value) => value.normalize("NFKC").trim().replace(/\s+/gu, " "))
  .pipe(z.string().min(1).max(48));

export const libraryTagColor = z
  .string()
  .regex(/^#[0-9a-f]{6}$/i)
  .toLowerCase()
  .nullable();
export type LibraryTag = { name: string; color: string | null };
export const libraryTagChanges = z
  .object({
    name: libraryTagName.optional(),
    color: libraryTagColor.optional(),
  })
  .strict()
  .refine(({ name, color }) => name !== undefined || color !== undefined);
export type LibraryTagChanges = z.infer<typeof libraryTagChanges>;

export const libraryTagTarget = z
  .object({
    arrangementId: z.string().uuid().optional(),
    musicalKey: musicalKeyInput.optional(),
  })
  .strict()
  .refine(({ arrangementId, musicalKey }) => !musicalKey || !!arrangementId);
export type LibraryTagTarget = z.infer<typeof libraryTagTarget>;

export const songInput = z.object({
  title: z.string().trim().min(1).max(200),
  author: z.string().trim().max(200).default(""),
  lyrics: z.string().max(100000).default(""),
  ccli: z.string().max(40).default(""),
});
export const stemGainDbInput = z.number().min(-24).max(12);
export const arrangementInput = z.object({
  name: z.string().trim().min(1).max(200),
  musicalKey: musicalKeyInput,
  bpm: z.number().int().min(20).max(300).nullable().default(null),
  timeSignature: z
    .enum(["2/4", "3/4", "4/4", "6/8", "9/8", "12/8"])
    .default("4/4"),
  chart: z.string().max(100000).default(""),
  playbackGainDb: stemGainDbInput.default(0),
  stemGainDbByKey: z.partialRecord(musicalKeyInput, stemGainDbInput).optional(),
  durationSeconds: z.number().int().min(0).max(14400).nullable().default(null),
});
export const resourceKind = z.enum(["pdf", "stem", "practice"]);
export type SongInput = z.infer<typeof songInput>;
export type ArrangementInput = z.infer<typeof arrangementInput>;
export type Resource = {
  local?: boolean;
  id: string;
  name: string;
  kind: "pdf" | "stem" | "practice";
  part?: StemPart | null;
  // Older offline snapshots can omit the key; use the chart's source key for those files.
  musicalKey?: MusicalKey;
  mime: string;
  bytes: number;
};
export const padInput = z
  .object({ name: z.string().trim().min(1).max(200) })
  .strict();
export type Pad = {
  id: string;
  name: string;
  resources: Resource[];
  trashedResources: Resource[];
};
export type AlbumArt = { arrangementId: string; version: string };

export type Arrangement = ArrangementInput & {
  trackTimings?: {
    trackId: string;
    musicalKey: string;
    markers: { ms: number; line: number; text: string }[];
  }[];
  albumArtVersion?: string | null;
  deletedAt?: string | null;
  id: string;
  songId: string;
  resources: Resource[];
  trashedResources: Resource[];
  tags?: LibraryTag[];
  keyTags?: Partial<Record<MusicalKey, LibraryTag[]>>;
};
export type SongFolder = { id: string; name: string };

export type Song = SongInput & {
  folderId?: string | null;
  folderName?: string | null;
  albumArt?: AlbumArt[];
  id: string;
  tags?: LibraryTag[];
  arrangements: Arrangement[];
  trashedArrangements?: Arrangement[];
  deletedAt?: string | null;
};

export const keyedMultitrack = z.templateLiteral([
  "multitrack:",
  musicalKeyInput,
]);

export const chartArrangementChoicesInput = z
  .object({
    document: z.union([z.literal("chart"), z.string().uuid()]).optional(),
    track: z
      .union([z.literal("multitrack"), keyedMultitrack, z.string().uuid()])
      .optional(),
  })
  .strict();
export type SongLibraryEntry = Pick<
  Song,
  "id" | "title" | "author" | "albumArt" | "tags" | "folderId"
> & {
  shortestSeconds: number | null;
  longestSeconds: number | null;
  hasPdf: boolean;
  hasTracks: boolean;
  lastScheduled: string | null;
  lastScheduledServiceId: string | null;
  timesScheduled: number;
};

export type SongSchedulingHistory = {
  entries: {
    id: string;
    date: string;
    serviceId: string;
    serviceName: string;
    serviceType: string | null;
    arrangement: string;
    key: string;
  }[];
  hasMore: boolean;
};

export const chartArrangementChoicePatch = chartArrangementChoicesInput.refine(
  ({ document, track }) => document !== undefined || track !== undefined,
);
export type ChartArrangementChoices = z.infer<
  typeof chartArrangementChoicesInput
>;
export function accentForeground(accent: string) {
  const rgb = [1, 3, 5].map(
    (index) => parseInt(accent.slice(index, index + 2), 16) / 255,
  );
  const linear = rgb.map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  );
  const luminance =
    linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
  return luminance >= 0.179 ? "#000" : "#fff";
}

export const accountAppearancePreferences = z.strictObject({
  theme: z.enum(["light", "dark", "system"]),
  accentColor: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .nullable(),
});
export const accountAppearancePatch = accountAppearancePreferences
  .partial()
  .refine((patch) => Object.values(patch).some((value) => value !== undefined));
export type AccountAppearancePreferences = z.infer<
  typeof accountAppearancePreferences
>;
export const chartDisplayPreferences = z.strictObject({
  showAlbumArt: z.boolean(),
  accentColor: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .nullable(),
  chordsUseAccentColor: z.boolean(),
});
export const chartDisplayPreferencePatch = chartDisplayPreferences
  .partial()
  .refine((patch) => Object.values(patch).some((value) => value !== undefined));
export type ChartDisplayPreferences = z.infer<typeof chartDisplayPreferences>;

export const chartArrangementChoicesById = z.record(
  z.string().uuid(),
  chartArrangementChoicesInput,
);

export type ChartArrangementSummary = {
  id: string;
  name: string;
  albumArtVersion?: string | null;
  chart: boolean;
  pdfs: Pick<Resource, "id" | "name" | "musicalKey">[];
};
export type ChartSongSummary = Pick<
  Song,
  "id" | "title" | "author" | "folderId" | "folderName"
> & {
  arrangements: ChartArrangementSummary[];
};
export type ChartSongCatalog = {
  songs: ChartSongSummary[];
  folders: SongFolder[];
};

export const outputRouteInput = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("mono"),
      channel: z.number().int().min(0).max(31),
    })
    .strict(),
  z
    .object({
      kind: z.literal("stereo"),
      firstChannel: z
        .number()
        .int()
        .min(0)
        .max(30)
        .refine((n) => n % 2 === 0, "Choose an adjacent stereo pair"),
    })
    .strict(),
]);
export const maxMixerGain = Math.pow(10, 6 / 20);
export const mixerGainInput = z.number().min(0).max(maxMixerGain);
export const rehearsalMixInput = z
  .object({
    master: mixerGainInput,
    tracks: z
      .record(
        z.string().uuid(),
        z
          .object({
            volume: mixerGainInput,
            muted: z.boolean(),
            route: outputRouteInput,
          })
          .strict(),
      )
      .refine((tracks) => Object.keys(tracks).length <= 128, "Too many stems"),
  })
  .strict();
export type OutputRoute = z.infer<typeof outputRouteInput>;
export type RehearsalMix = z.infer<typeof rehearsalMixInput>;

export const stemPartIds = [
  "click",
  "guide",
  "reference",
  "acoustic-guitar",
  "electric-guitar",
  "bass",
  "drums",
  "percussion",
  "piano",
  "keys",
  "strings",
  "brass",
  "woodwinds",
  "background-vocals",
  "tenor",
  "alto",
  "fx",
] as const;
export const stemPartInput = z.enum(stemPartIds);
export type StemPart = z.infer<typeof stemPartInput>;
export const stemPartLabels: Record<StemPart, string> = {
  click: "Click",
  guide: "Guide",
  reference: "Reference",
  "acoustic-guitar": "Acoustic Guitar",
  "electric-guitar": "Electric Guitar",
  bass: "Bass",
  drums: "Drums",
  percussion: "Percussion",
  piano: "Piano",
  keys: "Keys",
  strings: "Strings",
  brass: "Brass",
  woodwinds: "Woodwinds",
  "background-vocals": "Background Vocals",
  tenor: "Tenor",
  alto: "Alto",
  fx: "FX",
};
const stemRules: [StemPart, RegExp][] = [
  ["click", /\b(click|metronome|metronomo)\b/],
  ["guide", /\b(guide|guia|cues?|count ?in)\b/],
  ["reference", /\b(reference|referencia|ref|demo|full ?mix|original)\b/],
  [
    "acoustic-guitar",
    /\b(acoustic(?: guitar)?|ac ?gtr|a ?gtr|ag|guitarra acustica)\b/,
  ],
  [
    "electric-guitar",
    /\b(electric guitar|elec(?:tric)? ?gtr|e ?gtr|eg|guitarra electrica)\b/,
  ],
  ["bass", /\b(bass|bajo)\b/],
  [
    "percussion",
    /\b(percussion|percusion|precusion|perc|congas?|bongos?|shakers?|tambourine|tamborines?)\b/,
  ],
  [
    "drums",
    /\b(drums?|drumloop|bateria|kick|snare|toms?|cymbals?|hi ?hat|overheads?)\b/,
  ],
  ["piano", /\b(piano|pno)\b/],
  [
    "keys",
    /\b(keys?|keyboards?|organ|organo|teclados?|synth(?:s|esizer)?|pads?|arps?|hammond|rhodes)\b/,
  ],
  ["strings", /\b(strings?|cuerdas|violins?|violas?|cellos?)\b/],
  ["brass", /\b(brass|horns?|trumpets?|trombones?|tuba|metales)\b/],
  [
    "woodwinds",
    /\b(woodwinds?|sax(?:ophone)?|saxofon|flutes?|clarinets?|oboe|bassoon|flauta|vientos)\b/,
  ],
  [
    "background-vocals",
    /\b(background vocals?|backing vocals?|bgvs?|bvs?|choirs?|chorus|coros?)\b/,
  ],
  ["tenor", /\b(tenor)\b/],
  ["alto", /\b(alto)\b/],
  ["fx", /\b(fx|sfx|effects?|risers?|sweeps?|ambience|ambient)\b/],
];
export function inferStemPart(filename: string): StemPart | null {
  const name = filename
    .replace(/\.[^.]+$/, "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^a-z]+/g, " ");
  return stemRules.find(([, pattern]) => pattern.test(name))?.[0] ?? null;
}
export const routingPartIds = [...stemPartIds, "unassigned"] as const;
export type RoutingPart = (typeof routingPartIds)[number];
export const partRoutingPatch = z
  .object({ part: z.enum(routingPartIds), route: outputRouteInput.nullable() })
  .strict();
export const partRoutingInput = z.partialRecord(
  z.enum(routingPartIds),
  outputRouteInput,
);
export type PartRouting = Partial<Record<RoutingPart, OutputRoute>>;
export const audioPreferenceAppInput = z.enum(["charts", "slides"]);
export type AudioPreferenceApp = z.infer<typeof audioPreferenceAppInput>;
export const personalStemInput = z
  .object({
    volume: mixerGainInput.optional(),
    muted: z.boolean().optional(),
    solo: z.boolean().optional(),
    route: outputRouteInput.optional(),
  })
  .strict();
export const arrangementAudioInput = z
  .object({
    master: mixerGainInput.default(1),
    masterMuted: z.boolean().default(false),
    tracks: z.record(z.string().uuid(), personalStemInput).default({}),
  })
  .strict();
export type ArrangementAudioPreferences = z.infer<typeof arrangementAudioInput>;
export const arrangementAudioPatch = z.union([
  z.object({ master: mixerGainInput }).strict(),
  z.object({ masterMuted: z.boolean() }).strict(),
  z
    .object({
      resourceId: z.string().uuid(),
      volume: mixerGainInput.optional(),
      muted: z.boolean().optional(),
      solo: z.boolean().optional(),
      route: outputRouteInput.nullable().optional(),
    })
    .strict()
    .refine(
      (value) =>
        value.volume !== undefined ||
        value.muted !== undefined ||
        value.solo !== undefined ||
        value.route !== undefined,
      "Choose a preference to update",
    ),
]);
export type ArrangementAudioPatch = z.infer<typeof arrangementAudioPatch>;
export const decibelsToGain = (db: number) => Math.pow(10, db / 20);

export * from "./chart-annotations.js";

export * from "./transposition.js";
