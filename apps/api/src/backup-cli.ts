import { mkdir, readdir, writeFile, lstat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import { sql } from "drizzle-orm";
import { connect } from "@church/database";
import { S3Client, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { createMediaStorage } from "./storage.js";
import { readMediaInventory } from "./backup.js";
import {
  copyBackupMedia,
  hashFile,
  saveArtifactManifest,
  verifyArtifact,
} from "./backup-artifact.js";
import { booleanSetting } from "./runtime-config.js";
const execute = promisify(execFile);
// Keep credentials out of process arguments and diagnostic messages.
async function pg(
  command: "pg_dump" | "pg_restore",
  url: string,
  args: string[],
) {
  const parsed = new URL(url);
  if (!["postgres:", "postgresql:"].includes(parsed.protocol))
    throw new Error("A PostgreSQL TCP URL is required");
  for (const key of parsed.searchParams.keys())
    if (key !== "sslmode")
      throw new Error(
        "Backup tools support only the sslmode URL query parameter",
      );
  const env = {
    ...process.env,
    PGHOST: parsed.hostname,
    PGPORT: parsed.port || "5432",
    PGUSER: decodeURIComponent(parsed.username),
    PGPASSWORD: decodeURIComponent(parsed.password),
    PGDATABASE: decodeURIComponent(parsed.pathname.slice(1)),
    PGSSLMODE: parsed.searchParams.get("sslmode") || "prefer",
  };
  try {
    await execute(
      command,
      [
        ...args,
        ...(command === "pg_restore" ? ["--dbname", env.PGDATABASE] : []),
      ],
      { env, maxBuffer: 1024 * 1024 },
    );
  } catch {
    throw new Error(
      `${command} failed; verify client/server versions, credentials and database permissions`,
    );
  }
}
async function assertEmptyMedia(directory: string) {
  if ((process.env.MEDIA_STORAGE_DRIVER ?? "filesystem") === "filesystem") {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    if (
      (await lstat(directory)).isSymbolicLink() ||
      (await readdir(directory)).length
    )
      throw new Error(
        "Restore media directory must be empty and cannot be a symlink",
      );
  } else {
    const client = new S3Client({
      region: process.env.S3_REGION,
      endpoint: process.env.S3_ENDPOINT,
      forcePathStyle: booleanSetting("S3_FORCE_PATH_STYLE"),
      requestHandler: { connectionTimeout: 5000, requestTimeout: 120000 },
      credentials:
        process.env.S3_ACCESS_KEY_ID && process.env.S3_SECRET_ACCESS_KEY
          ? {
              accessKeyId: process.env.S3_ACCESS_KEY_ID,
              secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
              sessionToken: process.env.S3_SESSION_TOKEN,
            }
          : undefined,
    });
    try {
      const objects = await client.send(
        new ListObjectsV2Command({
          Bucket: process.env.S3_BUCKET,
          Prefix: process.env.S3_PREFIX ?? "",
          MaxKeys: 1,
        }),
      );
      if (objects.Contents?.length || objects.IsTruncated)
        throw new Error("Restore S3 prefix must be empty");
    } finally {
      client.destroy();
    }
  }
}
export async function runBackup(
  command: string,
  directory: string,
  quiesced: boolean,
) {
  if (!["create", "verify", "restore"].includes(command))
    throw new Error("Expected create, verify or restore");
  directory = resolve(directory);
  if (command === "verify") {
    await verifyArtifact(directory);
    return;
  }
  if (!quiesced)
    throw new Error(
      "Stop all application writers first, then supply --quiesced",
    );
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required");
  const mediaDirectory = process.env.MEDIA_DIR ?? "data/media";
  const storage = createMediaStorage(mediaDirectory);
  if (command === "restore") {
    // Fully verify the artifact before making any changes to the target.
    const manifest = await verifyArtifact(directory);
    const connection = connect(url);
    try {
      await connection.db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(824109)`);
        const rows = await tx.execute(
          sql`select count(*)::int as count from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname not in ('pg_catalog','information_schema') and n.nspname not like 'pg_toast%' and c.relkind in ('r','p','v','m','S','f')`,
        );
        if (Number(rows[0].count) !== 0)
          throw new Error("Restore requires a fresh empty database");
        await assertEmptyMedia(mediaDirectory);
        // Upload first: a media failure must not leave a populated database.
        for (const entry of manifest.media)
          await storage.putFile(
            entry.key,
            join(directory, "media", entry.key),
            entry.mime,
          );
        await pg("pg_restore", url, [
          "--single-transaction",
          "--exit-on-error",
          "--no-owner",
          "--no-privileges",
          join(directory, manifest.database.file),
        ]);
      });
    } finally {
      await connection.close();
    }
    return;
  }
  if (!process.env.APPLICATION_IMAGE)
    throw new Error(
      "APPLICATION_IMAGE must identify the image being backed up",
    );
  await mkdir(directory, { mode: 0o700 }); // Fail if already present; never overwrite.
  await writeFile(
    join(directory, "INCOMPLETE"),
    "Do not restore until manifest.json is verified.\n",
    { flag: "wx", mode: 0o600 },
  );
  const connection = connect(url);
  try {
    await connection.db.transaction(async (tx) => {
      await tx.execute(
        sql`set transaction isolation level repeatable read read only`,
      );
      const snapshot = await tx.execute(
        sql`select pg_export_snapshot() as snapshot`,
      );
      const entries = await readMediaInventory(tx);
      await pg("pg_dump", url, [
        "--format=custom",
        "--no-owner",
        "--snapshot",
        String(snapshot[0].snapshot),
        "--file",
        join(directory, "database.dump"),
      ]);
      const media = await copyBackupMedia(directory, storage, entries);
      await saveArtifactManifest(directory, {
        formatVersion: 2,
        createdAt: new Date().toISOString(),
        applicationImage: process.env.APPLICATION_IMAGE!,
        database: {
          file: "database.dump",
          sha256: await hashFile(join(directory, "database.dump")),
        },
        media,
      });
    });
    await verifyArtifact(directory, true);
    const { unlink } = await import("node:fs/promises");
    await unlink(join(directory, "INCOMPLETE"));
  } finally {
    await connection.close();
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [command, directory, ...flags] = process.argv.slice(2);
  if (!command || !directory || flags.some((flag) => flag !== "--quiesced"))
    throw new Error(
      "Usage: backup-cli.js create|verify|restore DIRECTORY --quiesced",
    );
  try {
    await runBackup(command, directory, flags.includes("--quiesced"));
    console.log(`Backup ${command} completed.`);
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Backup operation failed",
    );
    process.exitCode = 1;
  }
}
