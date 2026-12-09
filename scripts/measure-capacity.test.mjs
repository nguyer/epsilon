import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const execute = promisify(execFile);
test("capacity measurements count completed bodies and errors and never print credentials", async () => {
  let requests = 0;
  const token = "private-capacity-test-token";
  const server = createServer((req, res) => {
    assert.equal(req.headers.authorization, `Bearer ${token}`);
    if (req.url === "/api/operations") {
      res.setHeader("content-type", "application/json");
      res.end('{"draining":false}');
      return;
    }
    requests++;
    res.statusCode = requests % 3 === 0 ? 503 : 200;
    res.end("body");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    let output;
    await assert.rejects(async () => {
      try {
        await execute(
          process.execPath,
          [
            "scripts/measure-capacity.mjs",
            `http://127.0.0.1:${server.address().port}/api/songs`,
          ],
          {
            env: {
              ...process.env,
              CAPACITY_TOKEN: token,
              CAPACITY_SECONDS: "1",
              CAPACITY_CONCURRENCY: "2",
            },
          },
        );
      } catch (error) {
        assert.equal(error.code, 1);
        output = error.stdout;
        throw error;
      }
    });
    assert.ok(!output.includes(token));
    const result = JSON.parse(output);
    assert.equal(result.requests, requests);
    assert.equal(result.failures, Math.floor(requests / 3));
    assert.ok(result.requestsPerSecond > 0);
    assert.ok(result.latencyMs.p95 >= result.latencyMs.p50);
    assert.equal(result.before.draining, false);
    assert.equal(result.after.draining, false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
