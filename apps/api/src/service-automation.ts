import type { Database } from "@church/database";
import type { FastifyInstance } from "fastify";
import { generateScheduledServices } from "./modules/planning.js";
import { archiveOldServices } from "./modules/service-archiving.js";
import {
  calendarDateInZone,
  effectiveTimeZone,
  getServerLocation,
  nextMidnightInZone,
} from "./modules/server-location.js";

export function startServiceAutomation(app: FastifyInstance, db: Database) {
  const retryMs = 5 * 60_000;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | undefined;
  let refreshRequested = false;

  async function run() {
    const timeZone = effectiveTimeZone(await getServerLocation(db));
    const now = new Date();
    const [generated, archived] = await Promise.allSettled([
      generateScheduledServices(db, now, timeZone),
      archiveOldServices(db, { now, timeZone }),
    ]);
    if (generated.status === "fulfilled" && generated.value)
      app.log.info({ count: generated.value }, "Generated scheduled services");
    if (archived.status === "fulfilled" && archived.value)
      app.log.info({ count: archived.value }, "Archived past services");
    const failures = [generated, archived].filter(
      (result) => result.status === "rejected",
    );
    for (const failure of failures)
      app.log.error(failure.reason, "Service automation failed");
    const current = new Date();
    if (failures.length) return retryMs;
    if (
      calendarDateInZone(now, timeZone) !==
      calendarDateInZone(current, timeZone)
    )
      return 0;
    return nextMidnightInZone(current, timeZone) - current.getTime();
  }

  function start() {
    if (stopped) return;
    if (running) {
      refreshRequested = true;
      return;
    }
    clearTimeout(timer);
    running = run()
      .catch((error) => {
        app.log.error(error, "Service automation failed");
        return retryMs;
      })
      .then((delay) => {
        running = undefined;
        if (stopped) return;
        timer = setTimeout(start, refreshRequested ? 0 : delay);
        timer.unref();
        refreshRequested = false;
      });
  }

  app.addHook("onReady", async () => {
    start();
  });
  app.addHook("onResponse", async (req, reply) => {
    if (
      req.method === "PUT" &&
      req.url.split("?")[0] === "/api/settings/location" &&
      reply.statusCode < 300
    )
      start();
  });
  app.addHook("preClose", async () => {
    stopped = true;
    clearTimeout(timer);
    await running;
  });
}
