import { z } from "zod";
const id = z.string().min(1).max(100);
const timing = z
  .object({
    serviceId: id,
    itemId: id,
    arrangementId: id,
    trackId: id,
    musicalKey: z.string().min(1).max(8),
    title: z.string().max(200),
    at: z.number().int().nonnegative(),
    duration: z.number().int().positive().max(86400000),
    position: z.number().int().min(-10000),
    status: z.enum(["playing", "buffering", "paused", "ended", "stopped"]),
  })
  .strict()
  .refine((t) => t.position <= t.duration + 1000);
export type TrackTime = z.infer<typeof timing>;
export function readTrackTime(value: unknown) {
  return timing.safeParse(value).data;
}
