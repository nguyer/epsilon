import { connect } from "@church/database";
import { buildApp } from "./app.js";
import { resolve } from "node:path";
import { registerWeb } from "./web.js";
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
const connection = connect(process.env.DATABASE_URL);
const app = await buildApp(
  connection.db,
  resolve(process.env.MEDIA_DIR ?? "../../data/media"),
);
if (process.env.WEB_DIR) await registerWeb(app, resolve(process.env.WEB_DIR));
app.addHook("onClose", () => connection.close());
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    void app.close();
  });
await app.listen({
  port: Number(process.env.PORT ?? 3001),
  host: process.env.HOST ?? "127.0.0.1",
});
