import { collaborationSigner, deviceCredential } from "./collaboration.js";
import { booleanSetting } from "../runtime-config.js";
import {
  canSeeService,
  isChartsServiceView,
  type ServiceView,
} from "./service-visibility.js";
import {
  getMediaUploadSettings,
  mediaUploadSettings,
} from "./media-upload-settings.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  systemSettings,
  pushSubscriptions,
  slideOperators as users,
  slideSessions as sessions,
  mcpGrants,
  peopleGroups as groups,
  groupRoles as roles,
  groupMembers as members,
  type Database,
} from "@church/database";
import { eq, and, gt, sql } from "drizzle-orm";
import { z } from "zod";
import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
const derive = promisify(scrypt);
const ordinarySessionMs = 8 * 3600000;
const rememberedSessionMs = 30 * 24 * 3600000;
const renewWithinMs = 7 * 24 * 3600000;
const sessionCookie = (token: string, expiresAt: Date) =>
  `church_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000))}${booleanSetting("COOKIE_SECURE") ? "; Secure" : ""}`;
export const songReadApps = ["songs", "plans", "charts", "slides"] as const;
export const appNames = [
  "plans",
  "slides",
  "media",
  "songs",
  "charts",
  "people",
] as const;
const alphabetical = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, "en", { sensitivity: "base" }) ||
  a.name.localeCompare(b.name, "en");
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const fail = (code: number, message: string) => {
  throw Object.assign(new Error(message), { statusCode: code });
};
const name = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9_-]{3,40}$/);
// Existing passwords remain valid when the minimum changes.
const password = z.string().min(1).max(200);
async function minimumPasswordLength(db: Pick<Database, "select">) {
  const [settings] = await db
    .select({ minimum: systemSettings.minimumPasswordLength })
    .from(systemSettings)
    .where(eq(systemSettings.id, "church"));
  return settings?.minimum ?? 8;
}
const memberships = z.array(
  z
    .object({ groupId: z.string().uuid(), roleIds: z.array(z.string().uuid()) })
    .strict(),
);
const account = z
  .object({
    name,
    firstName: z.string().trim().max(100).default(""),
    lastName: z.string().trim().max(100).default(""),
    userType: z.enum(["User", "Admin"]),
    appAccess: z.array(z.enum(appNames)),
    enabled: z.boolean(),
    password: password.optional(),
    mustChangePassword: z.boolean().optional(),
    memberships: memberships.optional(),
  })
  .strict();
export async function hashPassword(
  db: Pick<Database, "select">,
  value: string,
) {
  const minimum = await minimumPasswordLength(db);
  if (Array.from(value).length < minimum)
    fail(400, `Password must be at least ${minimum} characters long.`);

  const salt = randomBytes(16).toString("hex");
  return (
    salt + ":" + ((await derive(value, salt, 64)) as Buffer).toString("hex")
  );
}
export { hash as hashSessionToken, sessionCookie };
export async function verifyPassword(value: string, encoded?: string) {
  const [salt, expected] = (
    encoded ?? "0".repeat(32) + ":" + "0".repeat(128)
  ).split(":");
  const calculated = (await derive(value, salt, 64)) as Buffer;
  const bytes = Buffer.from(expected ?? "", "hex");
  return (
    bytes.length === calculated.length && timingSafeEqual(calculated, bytes)
  );
}
export function peopleAuth(db: Database) {
  async function authenticate(
    token: string | undefined,
    allowPasswordChange = false,
  ) {
    if (!token) return fail(401, "Please sign in.");
    const [row] = await db
      .select({
        language: users.language,
        mustChangePassword: users.mustChangePassword,
        id: users.id,
        name: users.name,
        firstName: users.firstName,
        lastName: users.lastName,
        photoVersion: users.photoVersion,
        userType: users.userType,
        appAccess: users.appAccess,
        enabled: users.enabled,
        expiresAt: sessions.expiresAt,
        rememberMe: sessions.rememberMe,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.operatorId))
      .where(
        and(
          eq(sessions.tokenHash, hash(token)),
          gt(sessions.expiresAt, new Date()),
        ),
      );
    if (!row?.enabled)
      return fail(401, "Your session has expired. Please sign in again.");
    if (row.mustChangePassword && !allowPasswordChange)
      return fail(403, "Change your password to continue.");
    // Renew only near expiry, rather than writing to the database on every request.
    if (
      row.rememberMe &&
      row.expiresAt.getTime() - Date.now() < renewWithinMs
    ) {
      const expiresAt = new Date(Date.now() + rememberedSessionMs);
      await db
        .update(sessions)
        .set({ expiresAt })
        .where(eq(sessions.tokenHash, hash(token)));
      row.expiresAt = expiresAt;
    }
    return row;
  }
  const token = (req: FastifyRequest) =>
    req.headers.authorization?.replace(/^Bearer /, "") ??
    req.headers.cookie
      ?.split(";")
      .map((s) => s.trim())
      .find((s) => s.startsWith("church_session="))
      ?.slice(15);
  const operator = (req: FastifyRequest, allowPasswordChange = false) =>
    authenticate(token(req), allowPasswordChange);
  async function requireApps(req: FastifyRequest, ...apps: string[]) {
    const u = await operator(req);
    if (u.userType !== "Admin" && !apps.some((a) => u.appAccess.includes(a)))
      fail(403, "You do not have access to this app.");
    return u;
  }
  return {
    authenticate,
    operator,
    token,
    requireApps,
    revokeUser: (_id: string) => {},
  };
}
export async function people(
  app: FastifyInstance,
  db: Database,
  auth: ReturnType<typeof peopleAuth>,
) {
  const admin = async (req: FastifyRequest) => {
    const u = await auth.operator(req);
    if (u.userType !== "Admin")
      fail(403, "Only Admins can manage people and system settings.");
    return u;
  };
  const serverIdentity = async () =>
    (
      await db
        .select({
          defaultLanguage: systemSettings.defaultLanguage,
          churchName: systemSettings.churchName,
        })
        .from(systemSettings)
        .where(eq(systemSettings.id, "church"))
    )[0] ?? { defaultLanguage: "en", churchName: null };
  const defaultLanguage = async () => (await serverIdentity()).defaultLanguage;
  app.get("/api/auth/status", async () => {
    const [settings] = await db
      .select({
        defaultLanguage: systemSettings.defaultLanguage,
        hasLogo: sql<boolean>`${systemSettings.loginLogoMime} is not null`,
        hasDarkLogo: sql<boolean>`${systemSettings.darkLoginLogoMime} is not null`,
      })
      .from(systemSettings)
      .where(eq(systemSettings.id, "church"));
    return {
      defaultLanguage: settings?.defaultLanguage ?? "en",
      hasLogo: !!settings?.hasLogo,
      hasDarkLogo: !!settings?.hasDarkLogo,
      setup:
        !booleanSetting("DISABLE_PUBLIC_REGISTRATION") &&
        !(await db.select({ id: users.id }).from(users).limit(1)).length,
    };
  });
  app.post("/api/auth/collaboration", async (req, reply) => {
    const user = await auth.operator(req);
    const { device } = z
      .object({
        device: z
          .string()
          .length(88)
          .regex(/^[A-Za-z0-9+/]{87}=$/),
      })
      .strict()
      .parse(req.body);
    reply.header("Cache-Control", "no-store");
    return deviceCredential(await collaborationSigner(db), device, user);
  });
  app.get("/api/auth/me", async (req, reply) => {
    const u = await auth.operator(req, true);
    const token = auth.token(req)!;
    reply.header("Set-Cookie", sessionCookie(token, u.expiresAt));
    return { ...u, token, ...(await serverIdentity()) };
  });
  const languageChoice = z.enum(["en", "es"]);
  app.get("/api/auth/language", async (req) => {
    const u = await auth.operator(req);
    return { language: u.language, defaultLanguage: await defaultLanguage() };
  });
  app.put("/api/auth/language", async (req) => {
    const u = await auth.operator(req);
    const { language } = z
      .object({ language: languageChoice.nullable() })
      .strict()
      .parse(req.body);
    await db.update(users).set({ language }).where(eq(users.id, u.id));
    return { language, defaultLanguage: await defaultLanguage() };
  });
  app.get("/api/settings/language", async (req) => {
    await admin(req);
    return { defaultLanguage: await defaultLanguage() };
  });
  app.put("/api/settings/language", async (req) => {
    await admin(req);
    const data = z
      .object({ defaultLanguage: languageChoice })
      .strict()
      .parse(req.body);
    await db
      .insert(systemSettings)
      .values({ id: "church", ...data })
      .onConflictDoUpdate({ target: systemSettings.id, set: data });
    return data;
  });
  app.get("/api/settings/security", async (req) => {
    await admin(req);
    return { minimumPasswordLength: await minimumPasswordLength(db) };
  });
  app.put("/api/settings/security", async (req) => {
    await admin(req);
    const data = z
      .object({ minimumPasswordLength: z.number().int().min(1).max(200) })
      .strict()
      .parse(req.body);
    await db
      .insert(systemSettings)
      .values({ id: "church", ...data })
      .onConflictDoUpdate({ target: systemSettings.id, set: data });
    return data;
  });
  app.get("/api/settings/media", async (req) => {
    await admin(req);
    return getMediaUploadSettings(db);
  });
  app.put("/api/settings/media", async (req) => {
    await admin(req);
    const data = mediaUploadSettings.parse(req.body);
    await db
      .insert(systemSettings)
      .values({ id: "church", ...data })
      .onConflictDoUpdate({ target: systemSettings.id, set: data });
    return getMediaUploadSettings(db);
  });
  const attempts = new Map<string, { count: number; until: number }>();
  for (const action of ["login", "register"]) {
    const handler = async (req: FastifyRequest, reply: any) => {
      if (
        action === "register" &&
        booleanSetting("DISABLE_PUBLIC_REGISTRATION")
      )
        return fail(403, "Public registration is disabled.");
      const now = Date.now();
      for (const [k, v] of attempts) if (v.until < now) attempts.delete(k);
      const a = attempts.get(req.ip) ?? { count: 0, until: now + 60000 };
      attempts.set(req.ip, a);
      if (++a.count > 15)
        fail(429, "Please wait a minute before trying again.");
      const data = z
        .object({ name, password, rememberMe: z.boolean().default(false) })
        .strict()
        .parse(req.body);
      let [u] = await db.select().from(users).where(eq(users.name, data.name));
      if (action === "register") {
        u = await db.transaction(async (tx) => {
          await tx.execute(sql`select pg_advisory_xact_lock(824108)`);
          if ((await tx.select({ id: users.id }).from(users).limit(1)).length)
            return fail(403, "An Admin must create new accounts in People.");
          return (
            await tx
              .insert(users)
              .values({
                name: data.name,
                passwordHash: await hashPassword(tx, data.password),
                userType: "Admin",
              })
              .returning()
          )[0];
        });
      } else {
        const valid = await verifyPassword(data.password, u?.passwordHash);
        if (!u?.enabled || !valid)
          fail(401, "Username or password is incorrect.");
      }
      const token = randomBytes(32).toString("hex");
      const expiresAt = new Date(
        now + (data.rememberMe ? rememberedSessionMs : ordinarySessionMs),
      );
      await db.transaction(async (tx) => {
        const [current] = await tx
          .select({ id: users.id })
          .from(users)
          .where(
            and(
              eq(users.id, u.id),
              eq(users.enabled, true),
              eq(users.passwordHash, u.passwordHash),
            ),
          )
          .for("share");
        if (!current) fail(401, "Username or password is incorrect.");
        await tx.insert(sessions).values({
          tokenHash: hash(token),
          operatorId: u.id,
          rememberMe: data.rememberMe,
          expiresAt,
        });
      });
      reply.header("Set-Cookie", sessionCookie(token, expiresAt));
      return { token, name: u.name };
    };
    app.post(`/api/auth/${action}`, handler);
    app.post(`/api/slides/auth/${action}`, handler);
  }
  const logout = async (req: FastifyRequest, reply: any) => {
    const token = auth.token(req);
    if (token) {
      const sessionHash = hash(token);
      await db.transaction(async (tx) => {
        await tx
          .delete(pushSubscriptions)
          .where(eq(pushSubscriptions.sessionHash, sessionHash));
        await tx.delete(sessions).where(eq(sessions.tokenHash, sessionHash));
      });
    }
    reply.header("Set-Cookie", sessionCookie("", new Date(0)));
    return { ok: true };
  };
  app.post("/api/auth/logout", logout);
  app.post("/api/slides/auth/logout", logout);
  app.get("/api/slides/auth/me", (req) => auth.operator(req));
  const safe = {
    id: users.id,
    name: users.name,
    firstName: users.firstName,
    lastName: users.lastName,
    photoVersion: users.photoVersion,
    userType: users.userType,
    appAccess: users.appAccess,
    enabled: users.enabled,
  };
  app.get("/api/people", async (req) => {
    await auth.requireApps(req, "people");
    return {
      users: await db.select(safe).from(users).orderBy(users.name),
      groups: (await db.select().from(groups)).sort(alphabetical),
      roles: (await db.select().from(roles)).sort(alphabetical),
      members: await db.select().from(members),
    };
  });
  type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
  async function saveMemberships(
    tx: Tx,
    userId: string,
    data: z.infer<typeof memberships>,
  ) {
    if (new Set(data.map((d) => d.groupId)).size !== data.length)
      fail(400, "Each group can only be assigned once.");
    const all = await tx.select().from(roles);
    for (const d of data)
      for (const r of d.roleIds)
        if (!all.some((a) => a.id === r && a.groupId === d.groupId))
          fail(400, "Choose roles within the selected group.");
    await tx.delete(members).where(eq(members.userId, userId));
    if (data.length)
      await tx.insert(members).values(data.map((d) => ({ ...d, userId })));
  }
  app.post("/api/people/users", async (req, reply) => {
    const actor = await auth.requireApps(req, "people");
    const {
      password: pw,
      mustChangePassword,
      memberships: assignments,
      ...values
    } = account.parse(req.body);
    if (!pw) fail(400, "A password is required.");
    const encoded = await hashPassword(db, pw!);
    const u = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(824108)`);
      const [manager] = await tx
        .select()
        .from(users)
        .where(eq(users.id, actor.id));
      if (
        !manager?.enabled ||
        (manager.userType !== "Admin" && !manager.appAccess.includes("people"))
      )
        fail(403, "You do not have access to this app.");
      if (manager.userType !== "Admin" && values.userType === "Admin")
        fail(403, "Only Admins can create or promote Admin accounts.");
      const [u] = await tx
        .insert(users)
        .values({
          ...values,
          passwordHash: encoded,
          mustChangePassword: !!mustChangePassword,
        })
        .onConflictDoNothing()
        .returning(safe);
      if (!u) fail(409, "That username is already in use.");
      if (assignments) await saveMemberships(tx, u.id, assignments);
      return u;
    });
    return reply.code(201).send(u);
  });
  app.put<{ Params: { id: string } }>("/api/people/users/:id", async (req) => {
    const actor = await auth.requireApps(req, "people");
    const id = z.string().uuid().parse(req.params.id),
      d = account.parse(req.body);
    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(824108)`);
      const [old] = await tx.select().from(users).where(eq(users.id, id));
      if (!old) fail(404, "User not found.");
      const [manager] = await tx
        .select()
        .from(users)
        .where(eq(users.id, actor.id));
      if (
        !manager?.enabled ||
        (manager.userType !== "Admin" && !manager.appAccess.includes("people"))
      )
        fail(403, "You do not have access to this app.");
      if (manager.userType !== "Admin") {
        if (old.userType === "Admin")
          fail(
            403,
            "Only Admins can change Admin accounts. Use group assignments instead.",
          );
        if (d.userType === "Admin")
          fail(403, "Only Admins can create or promote Admin accounts.");
      }
      if (
        old.userType === "Admin" &&
        old.enabled &&
        (d.userType !== "Admin" || !d.enabled)
      ) {
        const admins = await tx
          .select()
          .from(users)
          .where(and(eq(users.userType, "Admin"), eq(users.enabled, true)));
        if (admins.length < 2) fail(409, "Keep at least one enabled Admin.");
      }
      const {
        password: pw,
        mustChangePassword,
        memberships: assignments,
        ...values
      } = d;
      if (mustChangePassword && (!pw || actor.id === id))
        fail(400, "Set a new password for another user to require a change.");
      const [u] = await tx
        .update(users)
        .set({
          ...values,
          ...(pw
            ? {
                passwordHash: await hashPassword(tx, pw),
                mustChangePassword: !!mustChangePassword,
              }
            : {}),
        })
        .where(eq(users.id, id))
        .returning(safe);
      if (assignments) await saveMemberships(tx, id, assignments);
      const revoked =
        !!pw ||
        old.enabled !== d.enabled ||
        old.userType !== d.userType ||
        (d.userType !== "Admin" &&
          JSON.stringify([...new Set(old.appAccess)].sort()) !==
            JSON.stringify([...new Set(d.appAccess)].sort()));
      if (revoked) {
        await tx.delete(sessions).where(eq(sessions.operatorId, id));
        await tx.delete(mcpGrants).where(eq(mcpGrants.userId, id));
      }
      return { user: u, revoked };
    });
    if (result.revoked) auth.revokeUser(id);
    return result.user;
  });
  app.delete<{ Params: { id: string } }>(
    "/api/people/users/:id",
    async (req) => {
      const actor = await admin(req);
      const id = z.uuid().parse(req.params.id).toLowerCase();
      if (actor.id === id) fail(403, "You cannot delete your own account.");
      await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(824108)`);
        const [manager] = await tx
          .select({ enabled: users.enabled, userType: users.userType })
          .from(users)
          .where(eq(users.id, actor.id));
        if (!manager?.enabled || manager.userType !== "Admin")
          fail(403, "Only Admins can manage people and system settings.");
        const [removed] = await tx
          .delete(users)
          .where(eq(users.id, id))
          .returning({ id: users.id });
        if (!removed) fail(404, "User not found.");
      });
      auth.revokeUser(id);
      return { ok: true };
    },
  );
  app.post("/api/people/groups", async (req, reply) => {
    await auth.requireApps(req, "people");
    const d = z
      .object({
        id: z.uuidv4().optional(),
        name: z.string().trim().min(1).max(100),
      })
      .strict()
      .parse(req.body);
    const [g] = await db
      .insert(groups)
      .values(d)
      .onConflictDoNothing()
      .returning();
    if (!g) fail(409, "That group already exists.");
    return reply.code(201).send(g);
  });
  app.put<{ Params: { id: string } }>("/api/people/groups/:id", async (req) => {
    await auth.requireApps(req, "people");
    const d = z
      .object({ name: z.string().trim().min(1).max(100) })
      .strict()
      .parse(req.body);
    return (
      await db
        .update(groups)
        .set(d)
        .where(eq(groups.id, z.string().uuid().parse(req.params.id)))
        .returning()
    )[0];
  });
  app.delete<{ Params: { id: string } }>(
    "/api/people/groups/:id",
    async (req) => {
      await auth.requireApps(req, "people");
      await db
        .delete(groups)
        .where(eq(groups.id, z.string().uuid().parse(req.params.id)));
      return { ok: true };
    },
  );
  app.post<{ Params: { id: string } }>(
    "/api/people/groups/:id/roles",
    async (req, reply) => {
      await auth.requireApps(req, "people");
      const d = z
        .object({
          id: z.uuidv4().optional(),
          name: z.string().trim().min(1).max(100),
        })
        .strict()
        .parse(req.body);
      return reply.code(201).send(
        (
          await db
            .insert(roles)
            .values({ ...d, groupId: z.string().uuid().parse(req.params.id) })
            .returning()
        )[0],
      );
    },
  );
  app.put<{ Params: { id: string } }>("/api/people/roles/:id", async (req) => {
    await auth.requireApps(req, "people");
    const { name } = z
      .object({ name: z.string().trim().min(1).max(100) })
      .strict()
      .parse(req.body);
    const [role] = await db
      .update(roles)
      .set({ name })
      .where(eq(roles.id, z.uuid().parse(req.params.id)))
      .returning();
    if (!role) fail(404, "Role not found.");
    return role;
  });
  app.delete<{ Params: { id: string } }>(
    "/api/people/roles/:id",
    async (req) => {
      await auth.requireApps(req, "people");
      const id = z.string().uuid().parse(req.params.id);
      await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(824108)`);
        await tx.delete(roles).where(eq(roles.id, id));
        const all = await tx.select().from(members);
        for (const m of all)
          if (m.roleIds.includes(id))
            await tx
              .update(members)
              .set({ roleIds: m.roleIds.filter((r) => r !== id) })
              .where(eq(members.id, m.id));
      });
      return { ok: true };
    },
  );
  app.put<{ Params: { id: string } }>(
    "/api/people/users/:id/memberships",
    async (req) => {
      await auth.requireApps(req, "people");
      const id = z.string().uuid().parse(req.params.id),
        data = memberships.parse(req.body);
      await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(824108)`);
        if (
          !(
            await tx
              .select({ id: users.id })
              .from(users)
              .where(eq(users.id, id))
          ).length
        )
          fail(404, "User not found.");
        await saveMemberships(tx, id, data);
      });
      return { ok: true };
    },
  );
  app.addHook("onRequest", async (req) => {
    const path = req.url.split("?")[0];
    if (
      !path.startsWith("/api/") ||
      /^\/api\/(health|ready|runtime|auth(?:\/|$))/.test(path) ||
      path.startsWith("/api/slides/auth/") ||
      path.startsWith("/api/slides/output/") ||
      (path === "/api/slides/fonts/face" &&
        ["GET", "HEAD"].includes(req.method)) ||
      /^\/api\/media\/assets\/[^/]+\/(?:content|thumbnail)$/.test(path)
    )
      return;
    const servicePath =
      /^\/api\/(?:services|slides\/services|chart-preferences\/services)\/([^/]+)(?:\/|$)/.exec(
        path,
      );
    const guardService = async (
      viewer: Awaited<ReturnType<typeof auth.operator>>,
      view?: ServiceView,
    ) => {
      if (!servicePath) return;
      const serviceId = z.uuid().parse(servicePath[1]);
      if (!(await canSeeService(db, viewer, serviceId, view)))
        fail(404, "Service not found");
    };
    if (path.startsWith("/api/people")) {
      await auth.requireApps(req, "people");
      return;
    }
    if (path.startsWith("/api/slides")) {
      const viewer = await auth.requireApps(req, "slides");
      if (/\/plan-(items|order)/.test(path))
        await auth.requireApps(req, "plans");
      await guardService(viewer);
      return;
    }
    if (path.startsWith("/api/media")) {
      await auth.requireApps(req, "media", "slides");
      return;
    }
    const read = ["GET", "HEAD"].includes(req.method);
    if (
      path.startsWith("/api/services") ||
      path.startsWith("/api/service-types")
    ) {
      if (!read || path.endsWith("/staffing")) {
        await auth.requireApps(req, "plans");
      } else if (isChartsServiceView(req)) {
        await guardService(await auth.requireApps(req, "charts", "plans"));
      } else {
        await guardService(await auth.operator(req), "plans");
      }
    } else if (servicePath && path.startsWith("/api/chart-preferences/")) {
      await guardService(await auth.requireApps(req, "charts"));
    } else if (/^\/api\/(songs|arrangements|resources)/.test(path))
      await auth.requireApps(req, ...(read ? songReadApps : ["songs"]));
  });
}
