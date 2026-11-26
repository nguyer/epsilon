import { eq } from "drizzle-orm";
import { z } from "zod";
import { systemSettings, type Database } from "@church/database";

// Media asset byte counts are stored as signed PostgreSQL integers.
export const mediaUploadSettings = z
  .object({ mediaUploadLimitMb: z.number().int().min(1).max(2047) })
  .strict();

export async function getMediaUploadSettings(db: Database) {
  const [settings] = await db
    .select({ mediaUploadLimitMb: systemSettings.mediaUploadLimitMb })
    .from(systemSettings)
    .where(eq(systemSettings.id, "church"));
  return settings ?? { mediaUploadLimitMb: 100 };
}
