import { test } from "node:test";
import assert from "node:assert/strict";
import { uploadResources } from "../src/resource-uploads";
test("stem batches upload sequentially, continue after failures and retry only failed files", async () => {
  const files = [
      { name: "Click.wav" },
      { name: "Guide.wav" },
      { name: "Keys.wav" },
    ],
    attempts: string[] = [],
    progress: string[] = [];
  let active = 0;
  const result = await uploadResources(
    files,
    async (file) => {
      active++;
      assert.equal(active, 1);
      attempts.push(file.name);
      await new Promise((resolve) => setTimeout(resolve, 1));
      active--;
      if (file === files[1]) throw new Error("Connection interrupted");
    },
    (value) => progress.push(`${value.index}/${value.total} ${value.name}`),
  );
  assert.deepEqual(
    attempts,
    files.map((f) => f.name),
  );
  assert.deepEqual(progress, [
    "1/3 Click.wav",
    "2/3 Guide.wav",
    "3/3 Keys.wav",
  ]);
  assert.deepEqual(result.failed, [files[1]]);
  assert.deepEqual(result.errors, ["Guide.wav: Connection interrupted"]);
  const retry = await uploadResources(
    result.failed,
    async (file) => {
      attempts.push(file.name);
    },
    () => {},
  );
  assert.deepEqual(retry.failed, []);
  assert.deepEqual(retry.errors, []);
  assert.deepEqual(attempts, [
    "Click.wav",
    "Guide.wav",
    "Keys.wav",
    "Guide.wav",
  ]);
});
