import { test } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { registerOfflineDelta } from "../src/offline-delta.js";
import { syncDictionary, restoreParts } from "@church/planning-model";
import { createHash } from "node:crypto";

test("offline sync transfers only changed rows in server order after authorization", async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  registerOfflineDelta(app);
  const rows = Array.from({ length: 80 }, (_, id) => ({
    id,
    title: "Canción " + id,
    arrangements: [{ chart: "Letra ".repeat(90) }],
  }));
  const next = [rows[60], { ...rows[5], title: "Coro" }, ...rows.slice(10, 30)];
  app.get("/api/songs", async (request, reply) =>
    request.headers.authorization
      ? next
      : reply.code(403).send({ message: "Denied" }),
  );
  const url = "/api/songs?offline=true";
  const known = syncDictionary(rows);
  const headers = { "x-epsilon-rows": [...known.keys()].join(",") };
  assert.equal((await app.inject({ url, headers })).statusCode, 403);
  const full = await app.inject({ url, headers: { authorization: "test" } });
  assert.deepEqual(full.json(), next);
  const part = await app.inject({
    url,
    headers: { ...headers, authorization: "test" },
  });
  assert.ok(part.body.length < full.body.length / 10);
  assert.equal(part.headers["cache-control"], "private, no-store");
  assert.equal(restoreParts(part.json(), [...known.values()]), full.body);
  assert.equal(
    part.headers["x-epsilon-digest"],
    createHash("sha256").update(full.body).digest("hex"),
  );
  const same = await app.inject({
    url,
    headers: {
      authorization: "test",
      "x-epsilon-rows": [...syncDictionary(next).keys()].join(","),
    },
  });
  assert.deepEqual(same.json(), [0]);
});
