import { sql } from "drizzle-orm";
import { z } from "zod";
import {
  resources,
  mediaAssets,
  scriptureTranslations,
  type Database,
} from "@church/database";
import { validateStorageKey, type MediaStorage } from "./storage.js";

const mediaEntry = z
  .object({
    key: z.string().refine((key) => {
      try {
        validateStorageKey(key);
        return true;
      } catch {
        return false;
      }
    }),
    bytes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    mime: z.string(),
  })
  .strict();
export const backupManifest = z
  .object({
    formatVersion: z.literal(1),
    createdAt: z.iso.datetime(),
    // Opaque references to operator-managed artifacts; never database credentials.
    databaseArtifact: z.string().min(1),
    applicationImage: z.string().min(1),
    media: z.array(mediaEntry),
  })
  .strict()
  .superRefine((value, context) => {
    if (
      new Set(value.media.map((entry) => entry.key)).size !== value.media.length
    )
      context.addIssue({ code: "custom", message: "Duplicate media keys" });
  });
export type BackupManifest = z.infer<typeof backupManifest>;
export interface BackupProvider {
  // Callers must quiesce writes and capture PostgreSQL plus canonical media together.
  create(
    manifest: BackupManifest,
    storage: MediaStorage,
  ): Promise<{ reference: string }>;
  // Implementations restore to a fresh target and verify integrity before traffic resumes.
  restore(
    reference: string,
    target: { databaseUrl: string; media: MediaStorage },
  ): Promise<BackupManifest>;
}
export async function mediaInventory(
  db: Database,
): Promise<BackupManifest["media"]> {
  // Includes Trash: database restoration must not leave recoverable rows without files.
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`set transaction isolation level repeatable read read only`,
    );
    return readMediaInventory(tx);
  });
}
// Also usable inside the exported snapshot transaction held by the backup CLI.
export async function readMediaInventory(
  tx: Pick<Database, "select">,
): Promise<BackupManifest["media"]> {
  const library = await tx
    .select({
      key: resources.storageKey,
      bytes: resources.bytes,
      mime: resources.mime,
    })
    .from(resources);
  const projection = await tx
    .select({
      id: mediaAssets.id,
      bytes: mediaAssets.bytes,
      mime: mediaAssets.mime,
    })
    .from(mediaAssets);
  const scripture = await tx
    .select({
      key: scriptureTranslations.storageKey,
      bytes: scriptureTranslations.bytes,
    })
    .from(scriptureTranslations);
  return [
    ...library,
    ...scripture.map((entry) => ({ ...entry, mime: "application/xml" })),
    ...projection.map(({ id, ...entry }) => ({
      key: `projection/${id}`,
      ...entry,
    })),
  ].sort((a, b) => a.key.localeCompare(b.key));
}

export async function verifyMediaInventory(
  storage: MediaStorage,
  entries: BackupManifest["media"],
) {
  for (const entry of entries) {
    mediaEntry.parse(entry);
    if ((await storage.size(entry.key)) !== entry.bytes)
      throw new Error(`Backup media size mismatch: ${entry.key}`);
  }
}
