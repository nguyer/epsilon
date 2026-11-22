import { chartPreferences } from "./modules/chart-preferences.js";
import { audioPreferences } from "./modules/audio-preferences.js";
import { serviceTypeRoutes } from "./modules/service-types.js";
import { people, peopleAuth } from "./modules/people.js";
import Fastify from "fastify";
import { RequestLogging } from "./request-logging.js";
import multipart from "@fastify/multipart";
import type { Database } from "@church/database";
import { ZodError } from "zod";
import { library } from "./modules/library.js";
import { slides } from "./modules/slides.js";
import { planning } from "./modules/planning.js";
export async function buildApp(db: Database, mediaDir: string) {
  const app = Fastify({
    logger: process.env.NODE_ENV !== "test",
    logController: new RequestLogging(),
    bodyLimit: 1024 * 1024,
  });
  await app.register(multipart, {
    limits: { fileSize: 100 * 1024 * 1024, files: 1, fields: 0 },
  });
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError)
      return reply
        .code(400)
        .send({ message: "Invalid input", issues: err.issues });
    const e = err as {
      statusCode?: number;
      cause?: { code?: string };
      code?: string;
    };
    const code = e.cause?.code ?? e.code;
    if (code === "23505")
      return reply.code(409).send({ message: "That name is already in use." });
    if (code === "23503")
      return reply.code(400).send({
        message:
          "One of the selected users, groups, or roles no longer exists.",
      });
    if (e.statusCode && e.statusCode < 500)
      return reply.code(e.statusCode).send({
        message: err instanceof Error ? err.message : "Request failed",
      });
    req.log.error(err);
    return reply
      .code(500)
      .send({ message: "The request could not be completed" });
  });
  app.get("/api/health", async () => ({ status: "ok" }));
  app.get("/api/runtime", async () => ({ readOnly: false }));
  const auth = peopleAuth(db);
  await people(app, db, auth);
  await library(app, db, mediaDir);
  await audioPreferences(app, db, auth);
  await chartPreferences(app, db, auth);
  await planning(app, db);
  await serviceTypeRoutes(app, db);
  await slides(app, db, mediaDir, auth);
  return app;
}
