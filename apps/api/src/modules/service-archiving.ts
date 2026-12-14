import {
  calendarDateInZone,
  effectiveTimeZone,
  getServerLocation,
} from "./server-location.js";
import { services, systemSettings, type Database } from "@church/database";
import { archiveCutoff, defaultServiceArchiving } from "@church/planning-model";
import { and, eq, isNull, lt, sql } from "drizzle-orm";

export async function getServiceArchiving(db: Database) {
  const [saved] = await db
    .select({
      autoArchiveServices: systemSettings.autoArchiveServices,
      archiveAfter: systemSettings.archiveAfter,
      archiveUnit: systemSettings.archiveUnit,
    })
    .from(systemSettings)
    .where(eq(systemSettings.id, "church"));
  return saved ?? defaultServiceArchiving;
}

export async function archiveOldServices(
  db: Database,
  {
    manual = false,
    now = new Date(),
    timeZone,
  }: { manual?: boolean; now?: Date; timeZone?: string } = {},
) {
  const settings = await getServiceArchiving(db);
  if (!manual && !settings.autoArchiveServices) return 0;
  const today = calendarDateInZone(
    now,
    timeZone ?? effectiveTimeZone(await getServerLocation(db)),
  );
  const result = await db
    .update(services)
    .set({
      archivedAt: now,
      revision: sql`${services.revision} + 1`,
      updatedAt: now,
    })
    .where(
      and(
        eq(services.isTemplate, false),
        isNull(services.archivedAt),
        lt(services.serviceDate, archiveCutoff(today, settings)),
        manual ? undefined : eq(services.restoredFromArchive, false),
      ),
    );
  return result.count;
}
