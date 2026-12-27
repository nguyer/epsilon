import { registerOfflineDelta } from "./offline-delta.js";
import { registerMcp } from "./mcp/index.js";
import { registerScripture } from "./modules/scripture.js";
import { assignmentPushRoutes } from "./modules/assignment-notifications.js";
import { serverControls } from "./modules/server-controls.js";
import { scheduling } from "./modules/scheduling.js";
import { translateMessage, type Language } from "@church/i18n";
import { chartPreferences } from "./modules/chart-preferences.js";
import { audioPreferences } from "./modules/audio-preferences.js";
import { serviceTypeRoutes } from "./modules/service-types.js";
import { accountSettings } from "./modules/account.js";
import { people, peopleAuth } from "./modules/people.js";
import Fastify from "fastify";
import { RequestLogging } from "./request-logging.js";
import multipart from "@fastify/multipart";
import { instrumentOperations } from "./operations.js";
import { createReadinessCheck } from "./readiness.js";
import type { Database } from "@church/database";
import { ZodError } from "zod";
import { mediaManagement } from "./modules/media-management.js";
import { library } from "./modules/library.js";
import { slideFonts } from "./modules/slide-fonts.js";
import { slides } from "./modules/slides.js";
import { planning } from "./modules/planning.js";
import { mediaQuotaBytes } from "./storage-quota.js";
import { trustedProxies, booleanSetting } from "./runtime-config.js";
export async function buildApp(db: Database, mediaDir: string) {
  mediaQuotaBytes();
  booleanSetting("COOKIE_SECURE");
  booleanSetting("DISABLE_PUBLIC_REGISTRATION");
  const app = Fastify({
    trustProxy: trustedProxies(),
    logger: process.env.NODE_ENV !== "test",
    logController: new RequestLogging(),
    bodyLimit: 1024 * 1024,
  });
  registerOfflineDelta(app);
  const operations = instrumentOperations(app);
  await app.register(multipart, {
    limits: { fileSize: 100 * 1024 * 1024, files: 1, fields: 0 },
  });
  // Some modules send validation/conflict responses directly instead of throwing.
  // Localize both paths without touching successful responses or user-authored data.
  app.addHook("onSend", async (req, reply, payload) => {
    if (
      reply.statusCode < 400 ||
      !req.url.startsWith("/api/") ||
      typeof payload !== "string"
    )
      return payload;
    const language: Language = /^es(?:[-,;]|$)/i.test(
      req.headers["accept-language"] ?? "",
    )
      ? "es"
      : "en";
    if (language === "en") return payload;
    try {
      const data = JSON.parse(payload);
      if (typeof data?.message === "string")
        data.message = translateMessage(language, data.message);
      return JSON.stringify(data);
    } catch {
      return payload;
    }
  });
  app.setErrorHandler((err, req, reply) => {
    const language: Language = /^es(?:[-,;]|$)/i.test(
      req.headers["accept-language"] ?? "",
    )
      ? "es"
      : "en";
    const message = (value: string) => translateMessage(language, value);
    if (err instanceof ZodError)
      return reply.code(400).send({
        message: message("Invalid input"),
        issues: err.issues.map((issue) => ({
          ...issue,
          message: message("Invalid input"),
        })),
      });
    const e = err as {
      statusCode?: number;
      cause?: { code?: string };
      code?: string;
    };
    const code = e.cause?.code ?? e.code;
    if (code === "23505")
      return reply
        .code(409)
        .send({ message: message("That name is already in use.") });
    if (code === "23503")
      return reply.code(400).send({
        message: message(
          "One of the selected users, groups, or roles no longer exists.",
        ),
      });
    if (e.statusCode && e.statusCode < 500)
      return reply.code(e.statusCode).send({
        message: message(err instanceof Error ? err.message : "Request failed"),
      });
    req.log.error(err);
    return reply
      .code(500)
      .send({ message: message("The request could not be completed") });
  });
  app.get("/api/health", async () => ({ status: "ok" }));
  const checkReadiness = createReadinessCheck(db);
  app.get("/api/ready", async (_req, reply) => {
    try {
      if (operations.draining)
        return reply.code(503).send({ status: "draining" });
      await checkReadiness();
      return { status: "ok" };
    } catch {
      return reply.code(503).send({ status: "unavailable" });
    }
  });
  app.get("/api/runtime", async () => ({ readOnly: false }));
  const auth = peopleAuth(db);
  // MCP is registered before the browser session hooks. Notify the Slides
  // hub only after a tool has committed an approved change.
  await app.register(async (plugin) =>
    registerMcp(plugin, db, auth, mediaDir, () => slideServices),
  );
  app.get("/api/operations", async (request, reply) => {
    const user = await auth.operator(request);
    if (user.userType !== "Admin")
      return reply
        .code(403)
        .send({ message: "Only Admins can view operational metrics." });
    return reply
      .header("Cache-Control", "no-store")
      .send(operations.snapshot());
  });
  await people(app, db, auth);
  await accountSettings(app, db, auth);
  serverControls(app, db, auth);
  assignmentPushRoutes(app, db, auth);
  await library(app, db, mediaDir, auth);
  await audioPreferences(app, db, auth);
  await chartPreferences(app, db, auth);
  await planning(app, db, auth);
  await scheduling(app, db, auth);
  await serviceTypeRoutes(app, db, auth);
  const slideServices = await slides(app, db, mediaDir, auth);
  registerScripture(app, db, mediaDir, auth);
  slideFonts(app);
  await mediaManagement(app, db, mediaDir, auth);
  return app;
}
