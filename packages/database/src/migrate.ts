import { migrate } from "drizzle-orm/postgres-js/migrator";
import { fileURLToPath } from "node:url";
import { connect } from "./index.js";
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
const connection = connect(process.env.DATABASE_URL);
try {
  await migrate(connection.db, {
    migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)),
  });
} finally {
  await connection.close();
}
