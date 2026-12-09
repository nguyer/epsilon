import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, symlink, unlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { FilesystemStorage } from "../src/storage.js";
import {
  copyBackupMedia,
  hashFile,
  saveArtifactManifest,
  verifyArtifact,
} from "../src/backup-artifact.js";
const key = "12345678-1234-1234-1234-123456789abc";
test("backup artifacts verify hashes and reject same-size corruption, symlinks, incomplete and duplicate manifests", async () => {
  const directory = await mkdtemp(join(tmpdir(), "epsilon-backup-"));
  const source = await mkdtemp(join(tmpdir(), "epsilon-source-"));
  try {
    await writeFile(join(source, key), "original");
    await writeFile(join(directory, "database.dump"), "database");
    const media = await copyBackupMedia(
      directory,
      new FilesystemStorage(source),
      [{ key, bytes: 8, mime: "audio/wav" }],
    );
    const manifest = {
      formatVersion: 2 as const,
      createdAt: new Date().toISOString(),
      applicationImage: "epsilon@sha256:test",
      database: {
        file: "database.dump" as const,
        sha256: await hashFile(join(directory, "database.dump")),
      },
      media,
    };
    await saveArtifactManifest(directory, manifest);
    assert.deepEqual(await verifyArtifact(directory), manifest);
    await assert.rejects(saveArtifactManifest(directory, manifest), /EEXIST/);
    await writeFile(join(directory, "INCOMPLETE"), "incomplete");
    await assert.rejects(verifyArtifact(directory), /incomplete/);
    await unlink(join(directory, "INCOMPLETE"));
    const mediaFile = join(directory, "media", key);
    await writeFile(mediaFile, "modified");
    await assert.rejects(verifyArtifact(directory), /checksum/);
    await unlink(mediaFile);
    await symlink(join(source, key), mediaFile);
    await assert.rejects(verifyArtifact(directory), /symlinks/);
    await unlink(mediaFile);
    await writeFile(mediaFile, "original");
    await writeFile(join(directory, "database.dump"), "tampered");
    await assert.rejects(
      verifyArtifact(directory),
      /Database artifact checksum/,
    );
    for (const invalid of [
      { ...manifest, media: [media[0], media[0]] },
      { ...manifest, media: [{ ...media[0], key: "../outside" }] },
      { ...manifest, formatVersion: 3 },
    ]) {
      await writeFile(
        join(directory, "manifest.json"),
        JSON.stringify(invalid),
      );
      await assert.rejects(verifyArtifact(directory));
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
    await rm(source, { recursive: true, force: true });
  }
});
