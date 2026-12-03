import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { connect, slideOperators, mediaAssets } from "@church/database";
import { bootstrapAdmin } from "../src/bootstrap-admin.js";
import { verifyPassword } from "../src/modules/people.js";
import { mediaInventory } from "../src/backup.js";
import { enforceStorageQuota, storageUsage } from "../src/storage-quota.js";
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
      process.env.DATABASE_POOL_MAX = "1";
      const limited = connect(url.toString());
      try {
        const queries = await Promise.all(
          [1, 2, 3].map(() =>
            limited.db.execute(
              sql`select pg_backend_pid() as pid, pg_sleep(0.02)`,
            ),
          ),
        );
        assert.equal(new Set(queries.map((rows) => rows[0].pid)).size, 1);
      } finally {
        await limited.close();
        delete process.env.DATABASE_POOL_MAX;
      }
      process.env.MEDIA_QUOTA_BYTES = "10";
      try {
        const uploads = await Promise.allSettled(
          [1, 2].map(() =>
            connection!.db.transaction(async (tx) => {
              await enforceStorageQuota(tx, 7);
              await tx.insert(mediaAssets).values({
                name: "quota-test",
                kind: "image",
                mime: "image/png",
                bytes: 7,
                deletedAt: new Date(),
              });
            }),
          ),
        );
        assert.equal(uploads.filter((r) => r.status === "fulfilled").length, 1);
        assert.equal(
          uploads.filter(
            (r) => r.status === "rejected" && r.reason.statusCode === 413,
          ).length,
          1,
        );
        assert.equal(
          await storageUsage(connection.db),
          7,
          "Trash counts against quota",
        );
        const inventory = await mediaInventory(connection.db);
        assert.equal(inventory.length, 1);
        assert.equal(inventory[0].bytes, 7);
        assert.ok(inventory[0].key.startsWith("projection/"));
        await connection.db.delete(mediaAssets);
        assert.equal(await storageUsage(connection.db), 0);
      } finally {
        delete process.env.MEDIA_QUOTA_BYTES;
      }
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
