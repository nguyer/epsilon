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
export const resourceKind = z.enum(["pdf", "stem"]);
export const stemSource = z.enum(["existing", "self-recorded"]);
export type SongInput = z.infer<typeof songInput>;
export type ArrangementInput = z.infer<typeof arrangementInput>;
export type Resource = {
  id: string;
  name: string;
  kind: "pdf" | "stem";
  source: string | null;
  mime: string;
  bytes: number;
};
export type Arrangement = ArrangementInput & {
  id: string;
  songId: string;
  resources: Resource[];
  trashedResources: Resource[];
};
export type Song = SongInput & { id: string; arrangements: Arrangement[] };
