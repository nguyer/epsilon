import { test } from "node:test";
import assert from "node:assert/strict";
import { serverReachable, syncState } from "../src/offline/sync-state";
test("sync icon distinguishes queued changes from downloads and gives problems priority", () => {
  const idle = {
    working: false,
    pending: false,
    offline: false,
    issue: false,
    downloading: false,
    missing: false,
  };
  assert.equal(syncState(idle), "synced");
  assert.equal(syncState({ ...idle, missing: true }), "available");
  assert.equal(syncState({ ...idle, offline: true }), "offline");
  assert.equal(syncState({ ...idle, downloading: true }), "downloading");
  assert.equal(
    syncState({ ...idle, working: true, downloading: true }),
    "syncing",
  );
  assert.equal(
    syncState({ ...idle, offline: true, working: true, pending: true }),
    "queued",
  );
  assert.equal(
    syncState({ ...idle, pending: true, downloading: true }),
    "queued",
  );
  assert.equal(syncState({ ...idle, working: true, issue: true }), "attention");
});
test("Plans detects airplane mode even without a browser offline event", async () => {
  const signal = new AbortController().signal;
  let calls = 0;
  const check: typeof fetch = async (path, options) => {
    calls++;
    assert.equal(path, "/api/health");
    assert.equal(options?.cache, "no-store");
    return Response.json({ status: "ok" });
  };
  assert.equal(await serverReachable(false, signal, check), false);
  assert.equal(calls, 0);
  assert.equal(
    await serverReachable(true, signal, async () => {
      throw new TypeError("Network unavailable");
    }),
    false,
  );
  assert.equal(
    await serverReachable(true, signal, async () => new Response("offline")),
    false,
  );
  assert.equal(await serverReachable(true, signal, check), true);
});

test("retries back off to five minutes and leave conflicts for review", async () => {
  const { retryable, retryDelay } = await import("../src/offline/sync-state");
  assert.deepEqual([0, 1, 2, 20].map(retryDelay), [5000, 10000, 20000, 300000]);
  for (const status of [400, 401, 403, 404, 409])
    assert.equal(retryable({ status }), false);
  for (const status of [408, 429, 503])
    assert.equal(retryable({ status }), true);
  assert.equal(retryable(new TypeError("network")), true);
});
