import { sql } from "drizzle-orm";
import type { Database } from "@church/database";
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
export function mediaQuotaBytes() {
  const value = process.env.MEDIA_QUOTA_BYTES;
  if (value === undefined || value === "") return undefined;
  const limit = Number(value);
  if (!Number.isSafeInteger(limit) || limit < 1)
    throw new Error("MEDIA_QUOTA_BYTES must be a positive safe integer");
  return limit;
}
// One snapshot of original file sizes, including Trash. No object-store requests.
export async function storageSummary(db: Database | Transaction) {
  const [row] = await db.execute(sql`select
    coalesce(sum(bytes) filter (where kind='pdf' and pad_id is null),0) as pdfs,
    coalesce(sum(bytes) filter (where pad_id is null and kind<>'pdf'),0) as tracks,
    coalesce(sum(bytes) filter (where pad_id is not null),0) as pads,
    (select coalesce(sum(bytes),0) from media_assets) as media,
    (select coalesce(sum(bytes),0) from scripture_translations) as scripture
    from resources`);
  const categories = {
    pdfs: Number(row.pdfs),
    tracks: Number(row.tracks),
    pads: Number(row.pads),
    media: Number(row.media),
    scripture: Number(row.scripture),
  };
  return {
    categories,
    usedBytes: Object.values(categories).reduce((a, b) => a + b, 0),
  };
}
export async function storageUsage(db: Database | Transaction) {
  return (await storageSummary(db)).usedBytes;
}
export async function enforceStorageQuota(tx: Transaction, addedBytes: number) {
  const limit = mediaQuotaBytes();
  if (limit === undefined) return;
  // Every upload takes this transaction lock before accounting and insertion.
  await tx.execute(sql`select pg_advisory_xact_lock(824110)`);
  if ((await storageUsage(tx)) + addedBytes > limit)
    throw Object.assign(new Error("Media storage quota exceeded."), {
      statusCode: 413,
    });
}
