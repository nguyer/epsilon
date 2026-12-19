import { sql } from "drizzle-orm";
import type { Database } from "@church/database";
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
export function mediaQuotaBytes() {
  const value = process.env.MEDIA_QUOTA_BYTES;
  if (value === undefined) return undefined;
  const limit = Number(value);
  if (!Number.isSafeInteger(limit) || limit < 1)
    throw new Error("MEDIA_QUOTA_BYTES must be a positive safe integer");
  return limit;
}
export async function storageUsage(db: Database | Transaction) {
  const [row] = await db.execute(sql`select
    (select coalesce(sum(bytes::bigint), 0) from resources) +
    (select coalesce(sum(bytes::bigint), 0) from media_assets) +
    (select coalesce(sum(bytes::bigint), 0) from scripture_translations) as bytes`);
  return Number(row.bytes);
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
