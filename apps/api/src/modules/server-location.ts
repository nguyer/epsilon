import { Temporal } from "@js-temporal/polyfill";
import { systemSettings, type Database } from "@church/database";
import { eq } from "drizzle-orm";
import { z } from "zod";

type Reader = Pick<Database, "select">;
function validTimeZone(value: string) {
  if (!/^[A-Za-z][A-Za-z0-9_+/-]*$/.test(value)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}
export const serverLocationInput = z
  .object({
    timeZone: z.string().min(1).max(100).refine(validTimeZone),
    fixedUtcOffset: z.number().int().min(-720).max(840).nullable(),
  })
  .strict();
type ServerLocation = z.infer<typeof serverLocationInput>;

export function hostTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC";
}

export async function getServerLocation(db: Reader): Promise<ServerLocation> {
  const [settings] = await db
    .select({
      timeZone: systemSettings.timeZone,
      fixedUtcOffset: systemSettings.fixedUtcOffset,
    })
    .from(systemSettings)
    .where(eq(systemSettings.id, "church"));
  return {
    timeZone: settings?.timeZone ?? hostTimeZone(),
    fixedUtcOffset: settings?.fixedUtcOffset ?? null,
  };
}

export function effectiveTimeZone(location: ServerLocation) {
  const offset = location.fixedUtcOffset;
  if (offset === null) return location.timeZone;
  const absolute = Math.abs(offset);
  return `${offset < 0 ? "-" : "+"}${String(Math.floor(absolute / 60)).padStart(2, "0")}:${String(absolute % 60).padStart(2, "0")}`;
}

function zonedNow(now: Date, timeZone: string) {
  return Temporal.Instant.fromEpochMilliseconds(
    now.getTime(),
  ).toZonedDateTimeISO(timeZone);
}
export function calendarDateInZone(now: Date, timeZone: string) {
  return zonedNow(now, timeZone).toPlainDate().toString();
}

export function nextMidnightInZone(now: Date, timeZone: string) {
  return zonedNow(now, timeZone).add({ days: 1 }).startOfDay()
    .epochMilliseconds;
}

export function endOfServiceInZone(
  serviceDate: string,
  startTime: string | null,
  duration: number,
  timeZone: string,
) {
  const date = Temporal.PlainDate.from(serviceDate);
  if (!startTime || duration <= 0)
    return date.add({ days: 1 }).toZonedDateTime(timeZone).epochMilliseconds;
  return date
    .toPlainDateTime(startTime)
    .toZonedDateTime(timeZone)
    .add({ minutes: duration }).epochMilliseconds;
}
