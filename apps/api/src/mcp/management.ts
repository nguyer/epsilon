import { randomBytes, randomUUID, createHash } from "node:crypto";
import {
  mcpSettingsInput,
  validPermissions,
  mcpPermission,
  type McpSettings,
} from "@church/planning-model";
import {
  systemSettings,
  mcpGrants as grants,
  mcpClients as clients,
  type Database,
} from "@church/database";
import { and, desc, eq, gt, isNotNull, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { songReadApps, type peopleAuth } from "../modules/people.js";
import { clientName, importMetadata, registration } from "./clients.js";

export const random = () => randomBytes(32).toString("base64url");
export const digest = (s: string) =>
  createHash("sha256").update(s).digest("base64url");
export type Auth = ReturnType<typeof peopleAuth>;
export async function settings(db: Database): Promise<McpSettings> {
  const [row] = await db
    .select({ config: systemSettings.mcp })
    .from(systemSettings)
    .where(eq(systemSettings.id, "church"));
  const origin = process.env.MCP_PUBLIC_ORIGIN ?? "";
  return mcpSettingsInput.parse(
    row?.config ?? {
      enabled: !!origin,
      origin,
      permissions: ["plans", "songs", "charts", "history"],
      accessMinutes: 15,
      refreshDays: 30,
      dynamicRegistration: false,
      personalTokens: false,
    },
  );
}
export function available(
  user: { userType: string; appAccess: string[] },
  config: McpSettings,
) {
  const admin = user.userType === "Admin";
  const songs = admin || songReadApps.some((a) => user.appAccess.includes(a));
  return config.permissions.filter((p) => {
    if (admin || p === "plans") return true;
    switch (p) {
      case "themesWrite":
      case "mediaPreviews":
      case "slidesWrite":
      case "slides":
        return user.appAccess.includes("slides");
      case "mediaWrite":
      case "media":
        return (
          user.appAccess.includes("media") || user.appAccess.includes("slides")
        );
      case "plansWrite":
        return user.appAccess.includes("plans");
      case "history":
      case "resourcesWrite":
      case "songsWrite":
      case "chartsWrite":
        return user.appAccess.includes("songs");
      default:
        return songs;
    }
  });
}
function fail(statusCode: number, message: string): never {
  throw Object.assign(new Error(message), { statusCode });
}
export function management(app: FastifyInstance, db: Database, auth: Auth) {
  const admin = async (req: FastifyRequest) => {
    if ((await auth.operator(req)).userType !== "Admin")
      fail(403, "Only Admins can manage people and system settings.");
  };
  const root = "/api/settings/mcp";
  const account = "/api/auth/mcp";
  app.addHook("onSend", async (_req, reply, payload) => {
    reply.header("Cache-Control", "no-store");
    return payload;
  });
  app.get(root, async (req) => {
    await admin(req);
    return {
      settings: await settings(db),
      clients: await db
        .select()
        .from(clients)
        .orderBy(clients.approved, clients.name),
    };
  });
  app.put(root, async (req) => {
    await admin(req);
    const config = mcpSettingsInput.parse(req.body);
    await db
      .insert(systemSettings)
      .values({ id: "church", mcp: config })
      .onConflictDoUpdate({ target: systemSettings.id, set: { mcp: config } });
    return config;
  });
  const clientPath = root + "/clients";
  app.post(clientPath, async (req) => {
    await admin(req);
    const input = z
      .union([
        z.object({ metadataUrl: z.string().url().max(1024) }).strict(),
        registration,
      ])
      .parse(req.body);
    const metadata = "metadataUrl" in input;
    const doc = metadata
      ? await importMetadata(input.metadataUrl).catch(() =>
          fail(400, "Could not verify public client metadata."),
        )
      : input;
    const [row] = await db
      .insert(clients)
      .values({
        id: metadata ? input.metadataUrl : randomUUID(),
        name: doc.client_name,
        redirects: doc.redirect_uris,
        approved: !metadata,
        kind: metadata ? "metadata" : "manual",
      })
      .returning();
    return row;
  });
  app.put(clientPath, async (req) => {
    await admin(req);
    const { id, approved } = z
      .object({ id: z.string(), approved: z.boolean() })
      .strict()
      .parse(req.body);
    await db.transaction(async (tx) => {
      const [client] = await tx
        .update(clients)
        .set({ approved })
        .where(eq(clients.id, id))
        .returning();
      if (!client) fail(404, "Client not found.");
      if (!approved) await tx.delete(grants).where(eq(grants.clientId, id));
    });
    return { ok: true };
  });
  app.delete(clientPath, async (req) => {
    await admin(req);
    const { id } = z.object({ id: z.string() }).parse(req.body);
    await db
      .delete(clients)
      .where(and(eq(clients.id, id), sql`${clients.kind} <> 'builtin'`));
    return { ok: true };
  });
  app.get(account, async (req) => {
    const user = await auth.operator(req),
      config = await settings(db);
    const connections = await db
      .select({
        id: grants.id,
        name: grants.name,
        personal: sql<boolean>`${grants.clientId} is null`,
        legacy: sql<boolean>`${grants.sessionHash} is not null`,
        permissions: grants.permissions,
        createdAt: grants.createdAt,
        lastUsedAt: grants.lastUsedAt,
        expiresAt: grants.expiresAt,
      })
      .from(grants)
      .where(
        and(
          eq(grants.userId, user.id),
          gt(grants.expiresAt, new Date()),
          isNotNull(grants.accessHash),
        ),
      )
      .orderBy(desc(grants.createdAt));
    return {
      endpoint: config.enabled ? config.origin + "/mcp" : null,
      personalTokens: config.enabled && config.personalTokens,
      available: available(user, config),
      connections,
    };
  });
  app.post(account, async (req, reply) => {
    const user = await auth.operator(req),
      config = await settings(db);
    const { name, permissions, days } = z
      .object({
        name: clientName,
        permissions: z
          .array(mcpPermission)
          .min(1)
          .max(mcpPermission.options.length),
        days: z.number().int().min(1).max(365),
      })
      .strict()
      .parse(req.body);
    if (
      !config.enabled ||
      !config.personalTokens ||
      !validPermissions(permissions) ||
      permissions.some((p) => !available(user, config).includes(p))
    )
      fail(403, "Access denied");
    const token = "eps_" + random();
    const expiresAt = new Date(Date.now() + days * 86400000);
    await db.insert(grants).values({
      userId: user.id,
      name,
      permissions: [...new Set(permissions)],
      resource: config.origin + "/mcp",
      codeHash: digest(random()),
      codeExpires: new Date(),
      accessHash: digest(token),
      expiresAt,
      accessExpires: expiresAt,
    });
    return reply.code(201).send({ token });
  });
  app.delete(account + "/:id", async (req) => {
    const user = await auth.operator(req),
      { id } = z.object({ id: z.uuid() }).parse(req.params);
    const [row] = await db
      .delete(grants)
      .where(and(eq(grants.userId, user.id), eq(grants.id, id)))
      .returning({ id: grants.id });
    if (!row) fail(404, "Connection not found.");
    return { ok: true };
  });
}
