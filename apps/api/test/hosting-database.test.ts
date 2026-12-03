import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { connect, slideOperators } from "@church/database";
import { bootstrapAdmin } from "../src/bootstrap-admin.js";
import { verifyPassword } from "../src/modules/people.js";
const execute = promisify(execFile);
test(
  "concurrent migrations and bootstrap are serialized and preserve existing accounts",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    const root = connect(process.env.TEST_DATABASE_URL!);
    const name = "hosting_" + randomUUID().replaceAll("-", "");
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.pathname = "/" + name;
    let connection: ReturnType<typeof connect> | undefined;
    try {
      await root.db.execute(sql`create database ${sql.identifier(name)}`);
      const runMigration = () =>
        execute(
          process.execPath,
          ["--import", "tsx", "packages/database/src/migrate.ts"],
          {
            cwd: fileURLToPath(new URL("../../../", import.meta.url)),
            env: { ...process.env, DATABASE_URL: url.toString() },
            timeout: 60000,
          },
        );
      await Promise.all([runMigration(), runMigration()]);
      await runMigration();
      connection = connect(url.toString());
      const results = await Promise.all([
        bootstrapAdmin(connection.db, "admin", "initial-password-long"),
        bootstrapAdmin(connection.db, "admin", "initial-password-long"),
      ]);
      assert.deepEqual(results.sort(), [false, true]);
      const [admin] = await connection.db.select().from(slideOperators);
      assert.equal(admin.userType, "Admin");
      assert.equal(admin.mustChangePassword, true);
      assert.ok(
        await verifyPassword("initial-password-long", admin.passwordHash),
      );
      assert.equal(
        await bootstrapAdmin(connection.db, "other", "different-password-long"),
        false,
      );
      assert.deepEqual(await connection.db.select().from(slideOperators), [
        admin,
      ]);
      await assert.rejects(bootstrapAdmin(connection.db, "admin", "short"));
    } finally {
      await connection?.close();
      await root.db.execute(
        sql`drop database if exists ${sql.identifier(name)} with (force)`,
      );
      await root.close();
    }
  },
);
