import { accountAppearancePatch } from "@church/music-model";
import type { FastifyInstance, FastifyReply } from "fastify";
import {
  slideOperators as users,
  slideSessions as sessions,
  mcpGrants,
  type Database,
} from "@church/database";
import { and, eq, gt } from "drizzle-orm";
import { z } from "zod";
import { randomBytes, randomUUID } from "node:crypto";
import {
  hashPassword,
  verifyPassword,
  hashSessionToken,
  sessionCookie,
  type peopleAuth,
} from "./people.js";
import { profilePhoto } from "./profile-photo.js";
const fail = (statusCode: number, message: string) =>
  Object.assign(new Error(message), { statusCode });
const profile = {
  id: users.id,
  name: users.name,
  firstName: users.firstName,
  lastName: users.lastName,
  photoVersion: users.photoVersion,
};
const input = z
  .object({
    name: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9_-]{3,40}$/),
    firstName: z.string().trim().max(100),
    lastName: z.string().trim().max(100),
  })
  .strict();
export async function accountSettings(
  app: FastifyInstance,
  db: Database,
  auth: ReturnType<typeof peopleAuth>,
) {
  const appearance = {
    theme: users.appearanceTheme,
    accentColor: users.appearanceAccentColor,
  };
  app.get("/api/auth/appearance", async (req, reply) => {
    const user = await auth.operator(req);
    const [preferences] = await db
      .select(appearance)
      .from(users)
      .where(eq(users.id, user.id));
    return reply.header("Cache-Control", "private, no-store").send(preferences);
  });
  app.patch("/api/auth/appearance", async (req) => {
    const user = await auth.operator(req);
    const { theme, accentColor } = accountAppearancePatch.parse(req.body);
    const [saved] = await db
      .update(users)
      .set({
        appearanceTheme: theme,
        appearanceAccentColor: accentColor?.toLowerCase() ?? accentColor,
      })
      .where(and(eq(users.id, user.id), eq(users.enabled, true)))
      .returning(appearance);
    if (!saved)
      throw fail(401, "Your session has expired. Please sign in again.");
    return saved;
  });
  app.get("/api/auth/profile", async (req) => {
    const user = await auth.operator(req);
    return (
      await db.select(profile).from(users).where(eq(users.id, user.id))
    )[0];
  });
  app.put("/api/auth/profile", async (req) => {
    const user = await auth.operator(req),
      data = input.parse(req.body);
    const [saved] = await db
      .update(users)
      .set(data)
      .where(and(eq(users.id, user.id), eq(users.enabled, true)))
      .returning(profile);
    if (!saved)
      throw fail(401, "Your session has expired. Please sign in again.");
    return saved;
  });
  const attempts = new Map<string, { count: number; until: number }>();
  app.post("/api/auth/password", async (req, reply) => {
    const user = await auth.operator(req, true),
      token = auth.token(req)!;
    const data = z
      .object({
        currentPassword: z.string().min(1).max(200),
        newPassword: z.string().min(1).max(200),
        confirmPassword: z.string().min(1).max(200),
      })
      .strict()
      .parse(req.body);
    if (data.newPassword !== data.confirmPassword)
      throw fail(400, "New passwords do not match.");
    const now = Date.now();
    for (const [id, value] of attempts)
      if (value.until < now) attempts.delete(id);
    const attempt = attempts.get(user.id) ?? { count: 0, until: now + 60000 };
    attempts.set(user.id, attempt);
    if (++attempt.count > 5)
      throw fail(429, "Please wait a minute before trying again.");
    const nextToken = randomBytes(32).toString("hex");
    const result = await db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(users)
        .where(and(eq(users.id, user.id), eq(users.enabled, true)))
        .for("update");
      const [session] = await tx
        .select()
        .from(sessions)
        .where(
          and(
            eq(sessions.tokenHash, hashSessionToken(token)),
            eq(sessions.operatorId, user.id),
            gt(sessions.expiresAt, new Date()),
          ),
        );
      if (!row || !session)
        throw fail(401, "Your session has expired. Please sign in again.");
      if (!(await verifyPassword(data.currentPassword, row.passwordHash)))
        throw fail(400, "Current password is incorrect.");
      if (row.mustChangePassword && data.currentPassword === data.newPassword)
        throw fail(
          400,
          "Choose a password different from your temporary password.",
        );
      await tx
        .update(users)
        .set({
          passwordHash: await hashPassword(tx, data.newPassword),
          mustChangePassword: false,
        })
        .where(eq(users.id, user.id));
      await tx.delete(mcpGrants).where(eq(mcpGrants.userId, user.id));
      await tx.delete(sessions).where(eq(sessions.operatorId, user.id));
      await tx.insert(sessions).values({
        tokenHash: hashSessionToken(nextToken),
        operatorId: user.id,
        rememberMe: session.rememberMe,
        expiresAt: session.expiresAt,
      });
      return { name: row.name, expiresAt: session.expiresAt };
    });
    attempts.delete(user.id);
    auth.revokeUser(user.id);
    reply.header("Set-Cookie", sessionCookie(nextToken, result.expiresAt));
    return { ok: true, token: nextToken, name: result.name };
  });
  app.post("/api/auth/profile/photo", async (req) => {
    const user = await auth.operator(req);
    const upload = await req.file({
      limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0 },
    });
    if (!upload) throw fail(400, "Choose a profile picture.");
    const bytes = await upload.toBuffer().catch((error) => {
      if (error.code === "FST_REQ_FILE_TOO_LARGE")
        throw fail(413, "Profile pictures must be 5 MB or smaller.");
      throw error;
    });
    if (upload.file.truncated)
      throw fail(413, "Profile pictures must be 5 MB or smaller.");
    const photoData = await profilePhoto(bytes),
      photoVersion = randomUUID();
    const [saved] = await db
      .update(users)
      .set({ photoData, photoVersion })
      .where(and(eq(users.id, user.id), eq(users.enabled, true)))
      .returning(profile);
    if (!saved)
      throw fail(401, "Your session has expired. Please sign in again.");
    return saved;
  });
  app.delete("/api/auth/profile/photo", async (req) => {
    const user = await auth.operator(req);
    const [saved] = await db
      .update(users)
      .set({ photoData: null, photoVersion: null })
      .where(eq(users.id, user.id))
      .returning(profile);
    return saved;
  });
  async function photo(reply: FastifyReply, id: string, enabledOnly = false) {
    const [row] = await db
      .select({ photo: users.photoData })
      .from(users)
      .where(
        and(
          eq(users.id, id),
          enabledOnly ? eq(users.enabled, true) : undefined,
        ),
      );
    if (!row?.photo) throw fail(404, "Profile picture not found.");
    return reply
      .header("Cache-Control", "private, no-store")
      .header("X-Content-Type-Options", "nosniff")
      .type("image/jpeg")
      .send(row.photo);
  }
  app.get("/api/auth/profile/photo", async (req, reply) => {
    const user = await auth.operator(req);
    return photo(reply, user.id);
  });
  app.get<{ Params: { id: string } }>(
    "/api/people/users/:id/photo",
    async (req, reply) => {
      await auth.requireApps(req, "people");
      return photo(reply, z.string().uuid().parse(req.params.id));
    },
  );
  app.get<{ Params: { id: string } }>(
    "/api/scheduling/users/:id/photo",
    async (req, reply) => {
      await auth.requireApps(req, "plans");
      return photo(reply, z.string().uuid().parse(req.params.id), true);
    },
  );
}
