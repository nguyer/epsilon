import { sql } from "drizzle-orm";
import type { Database } from "@church/database";
// Bound HTTP latency and coalesce probes while the driver is waiting on an outage.
export function createReadinessCheck(db: Database, timeoutMs = 2000) {
  let pending: Promise<void> | undefined;
  return async () => {
    pending ??= Promise.resolve()
      .then(() => db.execute(sql`select 1`))
      .then(() => {})
      .finally(() => {
        pending = undefined;
      });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        pending,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error("Readiness check timed out")),
            timeoutMs,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
}
