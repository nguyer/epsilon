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
export const songInput = z.object({
  title: z.string().trim().min(1).max(200),
  author: z.string().trim().max(200).default(""),
  lyrics: z.string().max(100000).default(""),
  ccli: z.string().max(40).default(""),
});
export const arrangementInput = z.object({
  name: z.string().trim().min(1).max(200),
  musicalKey: z.enum(keys),
  bpm: z.number().int().min(20).max(300).nullable().default(null),
  timeSignature: z
    .enum(["2/4", "3/4", "4/4", "6/8", "9/8", "12/8"])
    .default("4/4"),
  chart: z.string().max(100000).default(""),
});
export const resourceKind = z.enum(["pdf", "stem", "practice"]);
export const stemSource = z.enum(["existing", "self-recorded"]);
export type SongInput = z.infer<typeof songInput>;
export type ArrangementInput = z.infer<typeof arrangementInput>;
export type Resource = {
  id: string;
  name: string;
  kind: "pdf" | "stem" | "practice";
  source: string | null;
  mime: string;
  bytes: number;
};
export type Arrangement = ArrangementInput & {
  deletedAt?: string | null;
  id: string;
  songId: string;
  resources: Resource[];
  trashedResources: Resource[];
};
export type Song = SongInput & {
  id: string;
  arrangements: Arrangement[];
  trashedArrangements?: Arrangement[];
  deletedAt?: string | null;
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
export const rehearsalMixInput = z
  .object({
    master: z.number().min(0).max(1),
    tracks: z
      .record(
        z.string().uuid(),
        z
          .object({
            volume: z.number().min(0).max(1),
            muted: z.boolean(),
            route: outputRouteInput,
          })
          .strict(),
      )
      .refine((tracks) => Object.keys(tracks).length <= 128, "Too many stems"),
  })
  .strict();
export const rehearsalPresetInput = z
  .object({
    id: z.string().min(1).max(100),
    name: z.string().trim().min(1).max(80),
    arrangementId: z.string().uuid(),
    mix: rehearsalMixInput,
  })
  .strict();
export const rehearsalPresetLibraryInput = z
  .object({
    version: z.literal(1),
    presets: z.array(rehearsalPresetInput).max(100),
  })
  .strict()
  .refine(
    (library) =>
      new Set(library.presets.map((p) => p.id)).size === library.presets.length,
    "Duplicate preset IDs",
  );
export type OutputRoute = z.infer<typeof outputRouteInput>;
export type RehearsalMix = z.infer<typeof rehearsalMixInput>;
export type RehearsalPreset = z.infer<typeof rehearsalPresetInput>;
export type RehearsalPresetLibrary = z.infer<
  typeof rehearsalPresetLibraryInput
>;
