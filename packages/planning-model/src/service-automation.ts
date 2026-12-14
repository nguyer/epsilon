import { z } from "zod";
import { serviceDateInput } from "./service-date.js";

const weekday = z.number().int().min(0).max(6);
export const templateScheduleInput = z
  .object({
    enabled: z.boolean(),
    weeksAhead: z.number().int().min(0).max(52),
    firstDate: serviceDateInput,
    repeat: z.discriminatedUnion("kind", [
      z.object({
        kind: z.literal("weekly"),
        every: z.number().int().min(1).max(52),
        weekday,
      }),
      z.object({
        kind: z.literal("month-day"),
        day: z.number().int().min(1).max(31),
      }),
      z.object({
        kind: z.literal("month-weekday"),
        ordinal: z.union([z.literal(-1), z.number().int().min(1).max(5)]),
        weekday,
      }),
    ]),
  })
  .strict();
export type TemplateSchedule = z.infer<typeof templateScheduleInput>;
export type TemplateScheduleDetails = {
  schedule: TemplateSchedule;
  today: string;
  createdDates: string[];
};

export const serviceArchivingInput = z
  .object({
    autoArchiveServices: z.boolean(),
    archiveAfter: z.number().int().min(1).max(365),
    archiveUnit: z.enum(["days", "weeks", "months"]),
  })
  .strict();
export type ServiceArchiving = z.infer<typeof serviceArchivingInput>;
export const defaultServiceArchiving: ServiceArchiving = {
  autoArchiveServices: true,
  archiveAfter: 1,
  archiveUnit: "months",
};

const dayMs = 86_400_000;
const utcDate = (date: string) => new Date(date + "T00:00:00Z");
const dateString = (date: Date) => date.toISOString().slice(0, 10);

export function serverCalendarDate(now = new Date()) {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

export function defaultTemplateSchedule(today: string): TemplateSchedule {
  return {
    enabled: false,
    weeksAhead: 4,
    firstDate: today,
    repeat: { kind: "weekly", every: 1, weekday: utcDate(today).getUTCDay() },
  };
}

export function scheduledDates(schedule: TemplateSchedule, today: string) {
  const { firstDate, weeksAhead, repeat } = schedule;
  const anchor = utcDate(firstDate);
  if (repeat.kind === "weekly") {
    anchor.setUTCDate(
      anchor.getUTCDate() + ((repeat.weekday - anchor.getUTCDay() + 7) % 7),
    );
  }
  const dates: string[] = [];
  const start = utcDate(today).getTime();
  const end = start + weeksAhead * 7 * dayMs;
  for (
    let time = Math.max(start, anchor.getTime());
    time <= end;
    time += dayMs
  ) {
    const date = new Date(time);
    const day = date.getUTCDate();
    let matches: boolean;
    switch (repeat.kind) {
      case "weekly":
        matches = (time - anchor.getTime()) % (repeat.every * 7 * dayMs) === 0;
        break;
      case "month-day":
        matches = day === repeat.day;
        break;
      case "month-weekday":
        matches =
          date.getUTCDay() === repeat.weekday &&
          (repeat.ordinal === -1
            ? new Date(time + 7 * dayMs).getUTCMonth() !== date.getUTCMonth()
            : Math.ceil(day / 7) === repeat.ordinal);
        break;
    }
    if (matches) dates.push(dateString(date));
  }
  return dates;
}

export function archiveCutoff(
  today: string,
  { archiveAfter, archiveUnit }: ServiceArchiving,
) {
  const cutoff = utcDate(today);
  if (archiveUnit === "months") {
    const day = cutoff.getUTCDate();
    cutoff.setUTCDate(1);
    cutoff.setUTCMonth(cutoff.getUTCMonth() - archiveAfter);
    const following = new Date(cutoff);
    following.setUTCMonth(following.getUTCMonth() + 1, 0);
    cutoff.setUTCDate(Math.min(day, following.getUTCDate()));
  } else {
    cutoff.setUTCDate(
      cutoff.getUTCDate() - archiveAfter * (archiveUnit === "weeks" ? 7 : 1),
    );
  }
  return dateString(cutoff);
}
