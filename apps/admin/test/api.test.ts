import { test } from "node:test";
import assert from "node:assert/strict";
import { api } from "../src/api";
test("bodyless trash and restore requests omit JSON headers; real JSON and uploads keep their encoding", async (t) => {
  const requests: RequestInit[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: unknown, init: RequestInit) => {
      requests.push(init);
      return new Response(JSON.stringify({ ok: true }), {
        headers: { "Content-Type": "application/json" },
      });
    },
  );
  await api("/songs");
  await api("/resources/example", "DELETE");
  await api("/resources/example/restore", "POST");
  for (const request of requests) {
    assert.equal(new Headers(request.headers).get("Content-Type"), null);
    assert.equal(request.body, undefined);
  }
  await api("/services/example/items/example", "DELETE", { revision: 3 });
  assert.equal(
    new Headers(requests[3].headers).get("Content-Type"),
    "application/json",
  );
  assert.equal(requests[3].body, '{"revision":3}');
  const upload = new FormData();
  upload.append("file", new Blob(["audio"]), "stem.wav");
  await api("/arrangements/example/resources", "POST", upload);
  assert.equal(new Headers(requests[4].headers).get("Content-Type"), null);
  assert.equal(requests[4].body, upload);
  await api("/example", "POST", null);
  assert.equal(
    new Headers(requests[5].headers).get("Content-Type"),
    "application/json",
  );
  assert.equal(requests[5].body, "null");
});
