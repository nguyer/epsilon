import { initializeChurchName } from "./modules/server-controls.js";
import { startAssignmentPush } from "./assignment-push-worker.js";
import { startServiceAutomation } from "./service-automation.js";
import { createShutdown, shutdownSettings } from "./shutdown.js";
import { connect } from "@church/database";
import { buildApp } from "./app.js";
import { resolve } from "node:path";
import { registerWeb } from "./web.js";
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
const shutdownOptions = shutdownSettings();
const connection = connect(process.env.DATABASE_URL);
await initializeChurchName(connection.db, process.env.EPSILON_CHURCH_NAME);
const app = await buildApp(
  connection.db,
  resolve(process.env.MEDIA_DIR ?? "../../data/media"),
);
if (process.env.WEB_DIR) await registerWeb(app, resolve(process.env.WEB_DIR));
startServiceAutomation(app, connection.db);
startAssignmentPush(app, connection.db);
app.addHook("onClose", () => connection.close());
const shutdown = createShutdown(app, shutdownOptions, () => {
  app.log.error("Shutdown deadline exceeded");
  process.exit(1);
});
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    void shutdown().catch((error) => {
      app.log.error(error);
      process.exit(1);
    });
  });
await app.listen({
  port: Number(process.env.PORT ?? 3001),
  host: process.env.HOST ?? "127.0.0.1",
});
