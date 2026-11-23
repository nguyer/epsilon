import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  connect,
  slideOperators,
  slideSessions,
  systemSettings,
} from "@church/database";
import { eq, inArray } from "drizzle-orm";
import { buildApp } from "../src/app";
test(
  "language settings are persistent, validated, private to each user and Admin controlled",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.NODE_ENV = "test";
    const c = connect(process.env.TEST_DATABASE_URL!),
      dir = await mkdtemp(join(tmpdir(), "epsilon-language-"));
    let app = await buildApp(c.db, dir);
    app.get("/api/language-error-test", (_, reply) =>
      reply
        .code(409)
        .send({ message: "This service type changed. Reload before saving." }),
    );
    const ids: string[] = [];
    const [previous] = await c.db
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.id, "church"));
    async function account(userType: "User" | "Admin") {
      const token = randomBytes(24).toString("hex");
      const [user] = await c.db
        .insert(slideOperators)
        .values({
          name: "language-" + token.slice(0, 12),
          passwordHash: "fixture",
          userType,
          appAccess: [],
        })
        .returning();
      ids.push(user.id);
      await c.db.insert(slideSessions).values({
        operatorId: user.id,
        tokenHash: createHash("sha256").update(token).digest("hex"),
        expiresAt: new Date(Date.now() + 600000),
      });
      return { authorization: `Bearer ${token}` };
    }
    try {
      assert.match(
        (
          await app.inject({
            url: "/api/language-error-test",
            headers: { "accept-language": "es" },
          })
        ).json().message,
        /Este tipo de servicio cambió/,
      );
      const admin = await account("Admin"),
        a = await account("User"),
        b = await account("User");
      assert.equal(
        (await app.inject("/api/settings/language")).statusCode,
        401,
      );
      assert.equal(
        (await app.inject({ url: "/api/settings/language", headers: a }))
          .statusCode,
        403,
      );
      const system = (defaultLanguage: string, headers = admin) =>
        app.inject({
          method: "PUT",
          url: "/api/settings/language",
          headers,
          payload: { defaultLanguage },
        });
      assert.equal((await system("es", a)).statusCode, 403);
      assert.equal((await system("es")).statusCode, 200);
      assert.equal((await system("fr")).statusCode, 400);
      assert.equal(
        (await app.inject("/api/auth/status")).json().defaultLanguage,
        "es",
      );
      const own = (headers: typeof a, language: string | null, more = {}) =>
        app.inject({
          method: "PUT",
          url: "/api/auth/language",
          headers,
          payload: { language, ...more },
        });
      assert.equal((await own(a, "en")).statusCode, 200);
      assert.equal((await own(a, "fr")).statusCode, 400);
      assert.equal((await own(a, "es", { userId: ids[2] })).statusCode, 400);
      assert.deepEqual(
        (await app.inject({ url: "/api/auth/language", headers: a })).json(),
        { language: "en", defaultLanguage: "es" },
      );
      assert.deepEqual(
        (await app.inject({ url: "/api/auth/language", headers: b })).json(),
        { language: null, defaultLanguage: "es" },
      );
      const me = (await app.inject({ url: "/api/auth/me", headers: a })).json();
      assert.equal(me.language, "en");
      assert.equal(me.defaultLanguage, "es");
      await app.close();
      app = await buildApp(c.db, dir);
      assert.deepEqual(
        (await app.inject({ url: "/api/auth/language", headers: a })).json(),
        { language: "en", defaultLanguage: "es" },
      );
      assert.equal((await own(a, null)).statusCode, 200);
      assert.equal((await system("en")).statusCode, 200);
      assert.deepEqual(
        (await app.inject({ url: "/api/auth/language", headers: a })).json(),
        { language: null, defaultLanguage: "en" },
      );
      const [spanish, english] = await Promise.all([
        app.inject({
          url: "/api/settings/language",
          headers: { ...a, "accept-language": "es" },
        }),
        app.inject({
          url: "/api/settings/language",
          headers: { ...a, "accept-language": "en" },
        }),
      ]);
      assert.match(spanish.json().message, /Solo los administradores/);
      assert.match(english.json().message, /Only Admins/);
    } finally {
      await app.close();
      await c.db.delete(slideOperators).where(inArray(slideOperators.id, ids));
      if (previous)
        await c.db
          .insert(systemSettings)
          .values(previous)
          .onConflictDoUpdate({ target: systemSettings.id, set: previous });
      else
        await c.db
          .delete(systemSettings)
          .where(eq(systemSettings.id, "church"));
      await c.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
