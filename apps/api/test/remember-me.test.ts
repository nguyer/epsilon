import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, scryptSync } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect, slideOperators, slideSessions } from "@church/database";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
test(
  "remembered sessions survive reopening, renew sparingly and still expire or revoke correctly",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.NODE_ENV = "test";
    const c = connect(process.env.TEST_DATABASE_URL!),
      dir = await mkdtemp(join(tmpdir(), "epsilon-remember-"));
    let app = await buildApp(c.db, dir),
      userId = "";
    const username = "remember-" + randomBytes(6).toString("hex"),
      password = "remember-test-password",
      salt = randomBytes(16).toString("hex");
    const hash = (token: string) =>
      createHash("sha256").update(token).digest("hex");
    const cookie = (res: any) =>
      String(res.headers["set-cookie"]).split(";")[0];
    const maxAge = (res: any) =>
      Number(/Max-Age=(\d+)/.exec(String(res.headers["set-cookie"]))?.[1]);
    const read = async (token: string) =>
      (
        await c.db
          .select()
          .from(slideSessions)
          .where(eq(slideSessions.tokenHash, hash(token)))
      )[0];
    const login = (rememberMe?: boolean) =>
      app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: {
          name: username,
          password,
          ...(rememberMe === undefined ? {} : { rememberMe }),
        },
      });
    try {
      const [user] = await c.db
        .insert(slideOperators)
        .values({
          name: username,
          passwordHash:
            salt + ":" + scryptSync(password, salt, 64).toString("hex"),
        })
        .returning();
      userId = user.id;
      const ordinary = await login(),
        ordinaryToken = ordinary.json().token;
      assert.equal(ordinary.statusCode, 200);
      assert.equal((await read(ordinaryToken)).rememberMe, false);
      assert.ok(maxAge(ordinary) > 28790 && maxAge(ordinary) <= 28800);
      const remembered = await login(true),
        token = remembered.json().token;
      assert.equal(remembered.statusCode, 200);
      assert.equal((await read(token)).rememberMe, true);
      assert.ok(maxAge(remembered) > 2591990 && maxAge(remembered) <= 2592000);
      assert.match(String(remembered.headers["set-cookie"]), /HttpOnly/);
      await app.close();
      app = await buildApp(c.db, dir);
      const reopened = await app.inject({
        url: "/api/auth/me",
        headers: { cookie: cookie(remembered) },
      });
      assert.equal(reopened.statusCode, 200);
      assert.equal(reopened.json().token, token);
      assert.ok(maxAge(reopened) > 2591900);
      const expiresSoon = new Date(Date.now() + 3600000);
      await c.db
        .update(slideSessions)
        .set({ expiresAt: expiresSoon })
        .where(eq(slideSessions.tokenHash, hash(token)));
      const renewed = await app.inject({
        url: "/api/auth/me",
        headers: { cookie: cookie(remembered) },
      });
      assert.equal(renewed.statusCode, 200);
      assert.ok(maxAge(renewed) > 2591900);
      const renewedAt = (await read(token)).expiresAt.getTime();
      await app.inject({
        url: "/api/auth/me",
        headers: { cookie: cookie(remembered) },
      });
      assert.equal(
        (await read(token)).expiresAt.getTime(),
        renewedAt,
        "normal reads must not rewrite the session",
      );
      await c.db
        .update(slideSessions)
        .set({ expiresAt: expiresSoon })
        .where(eq(slideSessions.tokenHash, hash(ordinaryToken)));
      await app.inject({
        url: "/api/auth/me",
        headers: { cookie: cookie(ordinary) },
      });
      assert.equal(
        (await read(ordinaryToken)).expiresAt.getTime(),
        expiresSoon.getTime(),
        "ordinary sessions do not renew",
      );
      await c.db
        .update(slideSessions)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(slideSessions.tokenHash, hash(token)));
      assert.equal(
        (
          await app.inject({
            url: "/api/auth/me",
            headers: { cookie: cookie(remembered) },
          })
        ).statusCode,
        401,
        "expired sessions cannot renew",
      );
      const again = await login(true);
      await c.db
        .update(slideOperators)
        .set({ enabled: false })
        .where(eq(slideOperators.id, userId));
      assert.equal(
        (
          await app.inject({
            url: "/api/auth/me",
            headers: { cookie: cookie(again) },
          })
        ).statusCode,
        401,
      );
      await c.db
        .update(slideOperators)
        .set({ enabled: true })
        .where(eq(slideOperators.id, userId));
      const logout = await app.inject({
        method: "POST",
        url: "/api/auth/logout",
        headers: { cookie: cookie(again) },
      });
      assert.equal(maxAge(logout), 0);
      assert.equal(
        (
          await app.inject({
            url: "/api/auth/me",
            headers: { cookie: cookie(again) },
          })
        ).statusCode,
        401,
      );
      assert.equal(
        (
          await app.inject({
            method: "POST",
            url: "/api/auth/login",
            payload: { name: username, password, rememberMe: "true" },
          })
        ).statusCode,
        400,
      );
    } finally {
      await app.close();
      if (userId)
        await c.db.delete(slideOperators).where(eq(slideOperators.id, userId));
      await c.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
