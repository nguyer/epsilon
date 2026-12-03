import { test } from "node:test";
import assert from "node:assert/strict";
import { backupManifest, verifyMediaInventory } from "../src/backup.js";
import type { MediaStorage } from "../src/storage.js";
test("backup manifests reject traversal, duplicates and unsupported versions", async () => {
  const entry = {
    key: "12345678-1234-1234-1234-123456789abc",
    bytes: 10,
    mime: "audio/wav",
  };
  const manifest = {
    formatVersion: 1,
    createdAt: new Date().toISOString(),
    databaseArtifact: "protected-artifact",
    applicationImage: "image@sha256:abc",
    media: [entry],
  };
  assert.ok(backupManifest.safeParse(manifest).success);
  for (const invalid of [
    { ...manifest, formatVersion: 2 },
    { ...manifest, media: [entry, entry] },
    { ...manifest, media: [{ ...entry, key: "../outside" }] },
  ])
    assert.equal(backupManifest.safeParse(invalid).success, false);
  const storage = { size: async () => 9 } as unknown as MediaStorage;
  await assert.rejects(verifyMediaInventory(storage, [entry]), /size mismatch/);
});
