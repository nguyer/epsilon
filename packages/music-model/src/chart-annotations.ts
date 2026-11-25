import { z } from "zod";
const point = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]);
export const chartMark = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("text"),
      at: point,
      text: z.string().min(1).max(300),
      color: z.string().regex(/^#[0-9a-f]{6}$/i),
    })
    .strict(),
  z
    .object({
      kind: z.enum(["pen", "highlight"]),
      points: z.array(point).min(1).max(5000),
      thickness: z.number().min(0.5).max(64).optional(),
      color: z.string().regex(/^#[0-9a-f]{6}$/i),
    })
    .strict(),
]);

const chartAnchor = z
  .object({
    kind: z.literal("chart"),
    row: z.number().int().min(-1),
    column: z.number().int().nonnegative(),
    origin: z.tuple([z.number(), z.number()]),
    width: z.number().positive(),
    height: z.number().positive(),
    font: z.number().positive(),
  })
  .strict();
export const storedChartMark = z
  .object({
    id: z.string().uuid(),
    mark: chartMark,
    anchor: z.discriminatedUnion("kind", [
      chartAnchor,
      z
        .object({
          kind: z.literal("pdf"),
          page: z.number().int().nonnegative(),
        })
        .strict(),
    ]),
  })
  .strict();
export const chartAnnotationPatch = z
  .object({
    put: z.array(storedChartMark).max(3),
    remove: z.array(z.string().uuid()).max(500),
  })
  .strict();
export const chartAnnotationDocument = z.union([
  z.string().regex(/^chart:[0-9a-f]{1,8}:[0-9]{1,9}$/),
  z.templateLiteral(["pdf:", z.string().uuid()]),
]);
export type StoredChartMark = z.infer<typeof storedChartMark>;
export type ChartAnnotationPatch = z.infer<typeof chartAnnotationPatch>;
