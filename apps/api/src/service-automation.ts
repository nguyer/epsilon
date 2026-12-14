import type { Database } from "@church/database";
import type { FastifyInstance } from "fastify";
import { generateScheduledServices } from "./modules/planning.js";
import { archiveOldServices } from "./modules/service-archiving.js";

export function startServiceAutomation(app: FastifyInstance, db: Database) {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | undefined;

  async function run() {
    const now = new Date();
    const results = await Promise.allSettled([
      generateScheduledServices(db, now),
      archiveOldServices(db, { now }),
    ]);
    const [generated, archived] = results;
    if (generated.status === "fulfilled" && generated.value)
      app.log.info({ count: generated.value }, "Generated scheduled services");
    if (archived.status === "fulfilled" && archived.value)
      app.log.info({ count: archived.value }, "Archived past services");
    const failures = results.filter((result) => result.status === "rejected");
    for (const failure of failures)
      app.log.error(failure.reason, "Service automation failed");
    if (stopped) return;
    const current = new Date();
    const next = new Date(current);
    next.setHours(24, 0, 0, 0);
    // If a run spans midnight, reconcile the new calendar day immediately.
    const delay = failures.length
      ? 5 * 60_000
      : now.toDateString() === current.toDateString()
        ? next.getTime() - current.getTime()
        : 0;
    timer = setTimeout(start, delay);
    timer.unref();
  }

  function start() {
    running = run();
  }

  app.addHook("onReady", async () => {
    start();
  });
  app.addHook("preClose", async () => {
    stopped = true;
    clearTimeout(timer);
    await running;
  });
}
