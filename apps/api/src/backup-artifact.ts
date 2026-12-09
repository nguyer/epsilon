import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import { backupManifest, type BackupManifest } from "./backup.js";
import { validateStorageKey, type MediaStorage } from "./storage.js";
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const artifactManifest = z
  .object({
    formatVersion: z.literal(2),
    createdAt: z.iso.datetime(),
    applicationImage: z.string().min(1),
    database: z
      .object({ file: z.literal("database.dump"), sha256: hash })
      .strict(),
    media: z.array(
      z
        .object({
          key: z.string(),
          bytes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
          mime: z.string(),
          sha256: hash,
        })
        .strict(),
    ),
  })
  .strict()
  .superRefine((value, ctx) => {
    // Validate the existing canonical key and duplicate rules without weakening v1.
    const legacy = {
      formatVersion: 1,
      createdAt: value.createdAt,
      applicationImage: value.applicationImage,
      databaseArtifact: "database.dump",
      media: value.media.map(({ sha256, ...entry }) => entry),
    };
    if (!backupManifest.safeParse(legacy).success)
      ctx.addIssue({
        code: "custom",
        message: "Invalid or duplicate media keys",
      });
  });
export type ArtifactManifest = z.infer<typeof artifactManifest>;
export async function hashFile(file: string) {
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  return digest.digest("hex");
}
// Reject symlinks at every component, including ancestors of the artifact directory.
async function regularFile(directory: string, relative: string) {
  const absolute = resolve(directory, relative);
  if (!absolute.startsWith(resolve(directory) + sep))
    throw new Error("Artifact path escapes directory");
  let path = absolute;
  for (;;) {
    const entry = await lstat(path);
    if (entry.isSymbolicLink())
      throw new Error("Artifact symlinks are forbidden");
    if (path === absolute ? !entry.isFile() : !entry.isDirectory())
      throw new Error("Invalid artifact file type");
    const parent = dirname(path);
    if (parent === path) break;
    path = parent;
  }
  return absolute;
}
export async function copyBackupMedia(
  directory: string,
  storage: MediaStorage,
  entries: BackupManifest["media"],
) {
  const media: ArtifactManifest["media"] = [];
  for (const entry of entries) {
    validateStorageKey(entry.key);
    if (!Number.isSafeInteger(entry.bytes) || entry.bytes < 0)
      throw new Error("Invalid media size");
    const destination = join(directory, "media", entry.key);
    await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
    const digest = createHash("sha256");
    let bytes = 0;
    await pipeline(
      await storage.read(entry.key),
      new Transform({
        transform(chunk, _encoding, next) {
          bytes += chunk.length;
          digest.update(chunk);
          next(null, chunk);
        },
      }),
      createWriteStream(destination, { flags: "wx", mode: 0o600 }),
    );
    if (bytes !== entry.bytes)
      throw new Error(`Backup media size mismatch: ${entry.key}`);
    media.push({ ...entry, sha256: digest.digest("hex") });
  }
  return media;
}
export async function saveArtifactManifest(
  directory: string,
  manifest: ArtifactManifest,
) {
  await writeFile(
    join(directory, "manifest.json"),
    JSON.stringify(artifactManifest.parse(manifest), null, 2) + "\n",
    { flag: "wx", mode: 0o600 },
  );
}
export async function verifyArtifact(
  directory: string,
  allowIncomplete = false,
): Promise<ArtifactManifest> {
  if (!allowIncomplete) {
    const incomplete = await lstat(join(directory, "INCOMPLETE")).then(
      () => true,
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return false;
        throw error;
      },
    );
    if (incomplete) throw new Error("Backup is incomplete");
  }
  const manifest = artifactManifest.parse(
    JSON.parse(
      await readFile(await regularFile(directory, "manifest.json"), "utf8"),
    ),
  );
  if (
    (await hashFile(await regularFile(directory, manifest.database.file))) !==
    manifest.database.sha256
  )
    throw new Error("Database artifact checksum mismatch");
  for (const entry of manifest.media) {
    const file = await regularFile(directory, "media/" + entry.key);
    if (
      (await lstat(file)).size !== entry.bytes ||
      (await hashFile(file)) !== entry.sha256
    )
      throw new Error(`Media artifact checksum mismatch: ${entry.key}`);
  }
  return manifest;
}
