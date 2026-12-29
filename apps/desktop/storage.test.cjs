const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { storage, serverAddress } = require("./storage.cjs");

test("only HTTPS server roots and local development HTTP are allowed", () => {
  assert.equal(serverAddress("example.org:8080/"), "https://example.org:8080");
  assert.equal(
    serverAddress("http://localhost:3002/"),
    "http://localhost:3002",
  );
  for (const address of [
    "file:///",
    "https://",
    "http://example.org",
    "https://example.org/a",
    "https://a:b@example.org",
    "https://example.org?user=1",
  ])
    assert.equal(serverAddress(address), undefined);
});

async function temp(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "epsilon-files-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}
test("storage isolates profiles and commits complete files only", async (t) => {
  const root = await temp(t);
  const a = storage(path.join(root, "first")),
    b = storage(path.join(root, "second"));
  const file = { store: "audio", key: "a".repeat(64) };
  const write = (data, last, offset = 0) =>
    a({
      ...file,
      action: "write",
      data: Buffer.from(data).toString("base64"),
      offset,
      last,
    });
  const read = { ...file, action: "read" };
  await write("old", true);
  await write("first", false);
  assert.equal(await b(read), null);
  assert.equal(Buffer.from((await a(read)).data, "base64").toString(), "old");
  await assert.rejects(write("bad", true, 10));
  await write("second", true, 5);
  assert.deepEqual(await a({ ...read, offset: 5 }), {
    size: 11,
    data: Buffer.from("second").toString("base64"),
  });
  assert.deepEqual(await a({ ...file, action: "list" }), [file.key]);
  assert.equal(await a({ ...file, action: "usage" }), 11);
  await a({ ...file, action: "remove" });
  assert.equal(await a(read), null);
});
test("untrusted messages cannot supply paths or oversized writes", async (t) => {
  const files = storage(await temp(t));
  for (const command of [
    { store: "../prefs" },
    { key: "../../accounts.json" },
    { offset: -1 },
    { action: "write", data: "A".repeat(524289), last: true },
  ])
    await assert.rejects(
      files({ store: "prefs", key: "identity", action: "read", ...command }),
    );
});
