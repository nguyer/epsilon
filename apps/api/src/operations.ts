import type { FastifyInstance, FastifyRequest } from "fastify";
import { performance } from "node:perf_hooks";
declare module "fastify" {
  interface FastifyInstance {
    beginDrain(): void;
  }
}
export function instrumentOperations(app: FastifyInstance) {
  let draining = false,
    active = 0,
    completed = 0,
    failed = 0,
    aborted = 0,
    totalMs = 0,
    maxMs = 0;
  app.decorate("beginDrain", () => {
    draining = true;
  });
  const started = new WeakMap<FastifyRequest, number>();
  const finish = (request: FastifyRequest, status: number) => {
    const begin = started.get(request);
    if (begin === undefined) return;
    started.delete(request);
    active--;
    completed++;
    const duration = performance.now() - begin;
    totalMs += duration;
    maxMs = Math.max(maxMs, duration);
    if (status >= 500) failed++;
    if (status === 499) aborted++;
  };
  app.addHook("onRequest", async (request, reply) => {
    const path = request.url.split("?")[0];
    if (["/api/health", "/api/ready", "/api/operations"].includes(path)) return;
    if (draining)
      return reply
        .code(503)
        .header("Connection", "close")
        .send({ message: "Server is shutting down" });
    started.set(request, performance.now());
    active++;
  });
  app.addHook("onResponse", async (request, reply) => {
    finish(request, reply.statusCode);
  });
  app.addHook("onRequestAbort", async (request) => {
    finish(request, 499);
  });
  return {
    beginDrain() {
      draining = true;
    },
    get draining() {
      return draining;
    },
    snapshot() {
      return {
        draining,
        uptimeSeconds: process.uptime(),
        memory: process.memoryUsage(),
        requests: {
          active,
          completed,
          failed,
          aborted,
          meanMs: completed ? totalMs / completed : 0,
          maxMs,
        },
      };
    },
  };
}
