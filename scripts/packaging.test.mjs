import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp, rm, readdir } from "node:fs/promises";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { parse } from "yaml";
import { promotionArguments } from "./promote-images.mjs";
test("compiled entrypoints load without a TypeScript loader", async () => {
  for (const name of ["server", "migrate", "bootstrap-admin"]) {
    const env = { ...process.env };
    delete env.DATABASE_URL;
    const result = spawnSync(
      process.execPath,
      [resolve("apps/api/dist", name + ".js")],
      { env, encoding: "utf8" },
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /DATABASE_URL.*required/);
    assert.doesNotMatch(
      result.stderr,
      /ERR_MODULE_NOT_FOUND|ERR_UNKNOWN_FILE_EXTENSION|SyntaxError/,
    );
  }
});
test("image promotion requires both tested digests and cannot tag another repository", () => {
  const image = "ghcr.io/nguyer/epsilon",
    digests = ["sha256:" + "a".repeat(64), "sha256:" + "b".repeat(64)];
  assert.deepEqual(promotionArguments(image, [image + ":v1.2.3"], digests), [
    "buildx",
    "imagetools",
    "create",
    "--tag",
    image + ":v1.2.3",
    ...digests.map((digest) => image + "@" + digest),
  ]);
  assert.throws(() =>
    promotionArguments(image, ["ghcr.io/other/image:v1"], digests),
  );
  assert.throws(() =>
    promotionArguments(image, [image + ":v1"], digests.slice(0, 1)),
  );
  assert.throws(() =>
    promotionArguments(image, [image + ":v1"], ["not-a-digest", digests[1]]),
  );
});
test("release promotion depends on native smoke tests and reuses the frontend", async () => {
  const workflow = parse(await readFile(".github/workflows/ci.yml", "utf8"));
  const container = workflow.jobs.container;
  assert.deepEqual(
    container.strategy.matrix.include.map((entry) => entry.arch).sort(),
    ["amd64", "arm64"],
  );
  const build = container.steps.find((step) => step.id === "build");
  assert.equal(build.with["build-args"], "WEB_SOURCE=web-assets");
  assert.ok(
    container.steps.some(
      (step) => step.run === "bash scripts/smoke-compose.sh",
    ),
  );
  assert.ok(workflow.jobs.publish.needs.includes("container"));
  assert.ok(
    !workflow.jobs.publish.steps.some((step) =>
      step.uses?.startsWith("docker/build-push-action"),
    ),
  );
  assert.ok(
    workflow.jobs.publish.steps.some((step) =>
      step.run?.includes("promote-images.mjs"),
    ),
  );
});

test("runtime manifest preserves locked production versions and migration journal", async () => {
  const directory = await mkdtemp(join(tmpdir(), "epsilon-package-"));
  const target = join(directory, "runtime");
  try {
    execFileSync(process.execPath, ["scripts/prepare-runtime.mjs", target]);
    const sourceLock = parse(await readFile("pnpm-lock.yaml", "utf8"));
    const runtimeLock = parse(
      await readFile(join(target, "pnpm-lock.yaml"), "utf8"),
    );
    const manifest = JSON.parse(
      await readFile(join(target, "package.json"), "utf8"),
    );
    assert.deepEqual(runtimeLock.packages, sourceLock.packages);
    assert.deepEqual(runtimeLock.snapshots, sourceLock.snapshots);
    assert.equal(manifest.devDependencies, undefined);
    for (const [name, entry] of Object.entries(
      runtimeLock.importers["."].dependencies,
    )) {
      assert.ok(!name.startsWith("@church/"));
      assert.deepEqual(
        entry,
        sourceLock.importers["apps/api"].dependencies[name],
      );
    }
    const journal = JSON.parse(
      await readFile(join(target, "drizzle/meta/_journal.json"), "utf8"),
    );
    assert.ok(journal.entries.length > 0);
    assert.deepEqual(await readdir(join(target, "drizzle/meta")), [
      "_journal.json",
    ]);
    assert.equal(
      spawnSync(process.execPath, ["scripts/prepare-runtime.mjs", target])
        .status,
      1,
      "Never overwrite an existing directory",
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
