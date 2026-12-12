import { z } from "zod";

const outputBase = {
  id: z.string().min(1).max(64),
  name: z.string().max(80),
};
const audienceOptions = {
  themeId: z.uuid().optional(),
  chromaKey: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .optional(),
  muted: z.boolean().default(false),
};
export const maxConfidencePreviewLines = 8;
const confidenceOptions = {
  showChords: z.boolean().default(true),
  showNextLine: z.boolean().default(true),
  nextLineCount: z
    .number()
    .int()
    .min(1)
    .max(maxConfidencePreviewLines)
    .default(1),
  showClock: z.boolean().default(true),
  showTimer: z.boolean().default(true),
};
export const outputInput = z.discriminatedUnion("kind", [
  z.object({ ...outputBase, kind: z.literal("audience"), ...audienceOptions }),
  z.object({
    ...outputBase,
    kind: z.literal("confidence"),
    ...confidenceOptions,
  }),
]);
export const outputsInput = z
  .array(outputInput)
  .refine(
    (outputs) => new Set(outputs.map(({ id }) => id)).size === outputs.length,
  );
export type SlideOutput = z.infer<typeof outputInput>;
export type AudienceOutput = Extract<SlideOutput, { kind: "audience" }>;
export type ConfidenceOptions = Pick<
  Extract<SlideOutput, { kind: "confidence" }>,
  keyof typeof confidenceOptions
>;
export const defaultOutputs = [
  outputInput.parse({ id: "audience", kind: "audience", name: "" }),
  outputInput.parse({ id: "confidence", kind: "confidence", name: "" }),
];

export const outputThemeOverridesInput = z.record(
  z.string().min(1).max(64),
  z.uuid(),
);
export type OutputThemeOverrides = z.infer<typeof outputThemeOverridesInput>;

export const outputThemeRecordKey = (itemId: string) =>
  `output-themes:${itemId}`;
