import { createUploadBatch, type UploadBatch } from "../src/upload-batch";
import { test } from "node:test";
import assert from "node:assert/strict";
import { uploadForm, ApiError } from "../src/api";
import { uploadResources } from "../src/resource-uploads";

test("multipart uploads report byte progress and wait for the server result", async (t) => {
  class Request {
    upload = { onprogress: (_e: Partial<ProgressEvent>) => {} };
    status = 201;
    response: unknown = { id: "completed" };
    onload = () => {};
    onabort = () => {};
    onloadend = () => {};
    headers = new Map();
    open(method: string, url: string) {
      assert.equal(method, "POST");
      assert.equal(url, "/api/media/assets");
    }
    setRequestHeader(name: string, value: string) {
      this.headers.set(name, value);
    }
    abort() {
      this.onabort();
      this.onloadend();
    }
    send() {
      request = this;
    }
  }
  let request!: Request;
  const original = globalThis.XMLHttpRequest;
  Object.assign(globalThis, { XMLHttpRequest: Request });
  t.after(() => {
    if (original) globalThis.XMLHttpRequest = original;
    else Reflect.deleteProperty(globalThis, "XMLHttpRequest");
  });
  const progress: number[] = [];
  const controller = new AbortController();
  const send = () =>
    uploadForm(
      "/media/assets",
      new FormData(),
      (p) => progress.push(p),
      "test",
      controller.signal,
    );
  const done = send();
  assert.equal(request.headers.get("Authorization"), "Bearer test");
  request.upload.onprogress({ lengthComputable: false });
  for (const loaded of [100, 101, 600, 1000])
    request.upload.onprogress({ lengthComputable: true, loaded, total: 1000 });
  assert.deepEqual(progress, [10, 60, 100]);
  request.onload();
  request.onloadend();
  assert.deepEqual(await done, { id: "completed" });
  const failed = send();
  request.status = 413;
  request.response = { message: "Limit exceeded" };
  request.onload();
  request.onloadend();
  await assert.rejects(
    failed,
    (e: unknown) =>
      e instanceof ApiError &&
      e.status === 413 &&
      e.message === "Limit exceeded",
  );
  const cancelled = send();
  controller.abort();
  await assert.rejects(cancelled, { name: "AbortError" });
});

test("resource progress is scoped to the current file", async () => {
  const steps: string[] = [];
  await uploadResources(
    [{ name: "A" }, { name: "B" }],
    async (_, report) => report(75),
    (p) => steps.push(p.name + ":" + p.index + ":" + (p.percent ?? 0)),
  );
  assert.deepEqual(steps, ["A:1:0", "A:1:75", "B:2:0", "B:2:75"]);
});

test("cancelling active and pending files leaves the rest of the batch intact", async () => {
  let state!: UploadBatch;
  const run = createUploadBatch(
    ["a", "b", "c"].map((name) => new File(["test"], name)),
    (next) => (state = next),
  );
  const active = run(0, async (report, signal) => {
    report(25);
    await new Promise<void>((_, reject) =>
      signal.addEventListener("abort", () => reject(signal.reason)),
    );
  });
  assert.equal(state.percent, 25);
  state.cancel!(1);
  state.cancel!(0);
  await active;
  await run(1, async () => assert.fail("cancelled file was submitted"));
  await run(2, async (report, signal) => {
    assert.equal(state.index, 2);
    report(100);
    state.cancel!(2);
    assert.equal(signal.aborted, false);
  });
  assert.deepEqual(state.names, [null, null, "c"]);
  assert.equal(state.percent, 100);
});
