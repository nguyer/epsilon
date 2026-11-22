import { test } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { RequestLogging } from "../src/request-logging.js";
function fixture(logHealthChecks?: boolean) {
  const logs: Record<string, any>[] = [];
  const app = Fastify({
    logger: {
      stream: {
        write(line: string) {
          logs.push(JSON.parse(line));
        },
      },
    },
    logController: new RequestLogging(logHealthChecks),
  });
  app.get("/api/health", async (request, reply) => {
    if ((request.query as { fail?: string }).fail)
      return reply.code(503).send({ status: "unavailable" });
    return { status: "ok" };
  });
  app.get("/api/runtime", async () => ({ readOnly: false }));
  return { app, logs };
}
test("successful GET, HEAD and query-string health checks are quiet by default; normal requests retain logs", async () => {
  const { app, logs } = fixture(false);
  try {
    for (const url of ["/api/health", "/api/health?probe=docker"])
      assert.equal((await app.inject(url)).statusCode, 200);
    assert.equal(
      (await app.inject({ method: "HEAD", url: "/api/health" })).statusCode,
      200,
    );
    assert.equal(logs.length, 0);
    await app.inject("/api/runtime");
    assert.deepEqual(
      logs.map((line) => line.msg),
      ["incoming request", "request completed"],
    );
  } finally {
    await app.close();
  }
});
test("unsuccessful health checks remain visible with logging disabled", async () => {
  const { app, logs } = fixture(false);
  try {
    assert.equal((await app.inject("/api/health?fail=1")).statusCode, 503);
    assert.ok(
      logs.some(
        (line) =>
          line.msg === "health check failed" && line.res.statusCode === 503,
      ),
    );
  } finally {
    await app.close();
  }
});
test("health-check logging can be enabled by the environment", async () => {
  const previous = process.env.LOG_HEALTH_CHECKS;
  process.env.LOG_HEALTH_CHECKS = "true";
  const { app, logs } = fixture();
  try {
    await app.inject("/api/health");
    assert.deepEqual(
      logs.map((line) => line.msg),
      ["incoming request", "request completed"],
    );
  } finally {
    await app.close();
    if (previous === undefined) delete process.env.LOG_HEALTH_CHECKS;
    else process.env.LOG_HEALTH_CHECKS = previous;
  }
});
