import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "./schema.js";
export * from "./schema.js";
export function connect(url: string) {
  const max = Number(process.env.DATABASE_POOL_MAX ?? 10);
  if (!Number.isSafeInteger(max) || max < 1)
    throw new Error("DATABASE_POOL_MAX must be a positive integer");
  const client = postgres(url, { max });
  return { db: drizzle(client, { schema }), close: () => client.end() };
}
export type Database = ReturnType<typeof connect>["db"];
