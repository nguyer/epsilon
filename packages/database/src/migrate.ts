import { migrate } from "drizzle-orm/postgres-js/migrator";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { fileURLToPath } from "node:url";
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
// One non-expiring connection holds the session lock across Drizzle's transaction.
// Requires a direct connection or session pooling, never transaction pooling.
const client = postgres(process.env.DATABASE_URL, {
  max: 1,
  idle_timeout: 0,
  max_lifetime: 0,
});
try {
  await client`select pg_advisory_lock(824109)`;
  await migrate(drizzle(client), {
    migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)),
  });
} finally {
  // Closing the connection also releases its lock, including on migration failure.
  await client.end();
}
