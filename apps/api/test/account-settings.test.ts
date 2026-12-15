import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { and, eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { connect, slideOperators, slideSessions } from "@church/database";
import { buildApp } from "../src/app.js";
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVZkAAAAASUVORK5CYII=",
  "base64",
);
test(
  "personal settings enforce ownership even with People access; photos are private and password rotation confirms current credentials",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.NODE_ENV = "test";
    const root = connect(process.env.TEST_DATABASE_URL!),
      database = "account_test_" + randomUUID().replaceAll("-", ""),
      directory = await mkdtemp(join(tmpdir(), "account-test-"));
    let c: ReturnType<typeof connect> | undefined,
      app: Awaited<ReturnType<typeof buildApp>> | undefined,
      created = false;
    try {
      await root.db.execute(sql`create database ${sql.identifier(database)}`);
      created = true;
      const url = new URL(process.env.TEST_DATABASE_URL!);
      url.pathname = "/" + database;
      c = connect(url.href);
      await migrate(c.db, {
        migrationsFolder: fileURLToPath(
          new URL("../../../packages/database/drizzle", import.meta.url),
        ),
      });
      app = await buildApp(c.db, directory);
      const call = (method: any, path: string, payload?: any, token?: string) =>
        app!.inject({
          method,
          url: path,
          payload,
          headers: token ? { authorization: `Bearer ${token}` } : {},
        });
      const ok = async (
        method: any,
        path: string,
        payload?: any,
        token?: string,
      ) => {
        const r = await call(method, path, payload, token);
        assert.ok(r.statusCode < 400, r.body);
        return r.json();
      };
      const admin = await ok("POST", "/api/auth/register", {
        name: "admin",
        password: "admin-password-long",
      });
      const owner = await ok(
        "POST",
        "/api/people/users",
        {
          name: "volunteer",
          firstName: "Jamie",
          lastName: "Smith",
          userType: "User",
          enabled: true,
          appAccess: ["people"],
          password: "original-password-long",
        },
        admin.token,
      );
      const other = await ok(
        "POST",
        "/api/people/users",
        {
          name: "otheruser",
          userType: "User",
          enabled: true,
          appAccess: [],
          password: "other-password-long",
        },
        admin.token,
      );
      const login = await ok("POST", "/api/auth/login", {
        name: owner.name,
        password: "original-password-long",
        rememberMe: true,
      });
      const second = await ok("POST", "/api/auth/login", {
        name: owner.name,
        password: "original-password-long",
      });
      assert.equal((await call("GET", "/api/operations")).statusCode, 401);
      assert.equal(
        (await call("GET", "/api/operations", undefined, login.token))
          .statusCode,
        403,
      );
      const operations = await call(
        "GET",
        "/api/operations",
        undefined,
        admin.token,
      );
      assert.equal(operations.statusCode, 200);
      assert.equal(operations.headers["cache-control"], "no-store");
      assert.ok(operations.json().memory.rss > 0);
      const appearancePath = "/api/auth/appearance";
      assert.equal((await call("GET", appearancePath)).statusCode, 401);
      assert.deepEqual(
        await ok("GET", appearancePath, undefined, login.token),
        {
          theme: "system",
          accentColor: null,
        },
      );
      assert.deepEqual(
        await ok("PATCH", appearancePath, { theme: "dark" }, login.token),
        {
          theme: "dark",
          accentColor: null,
        },
      );
      assert.deepEqual(
        await ok(
          "PATCH",
          appearancePath,
          { accentColor: "#71C1FF" },
          login.token,
        ),
        {
          theme: "dark",
          accentColor: "#71c1ff",
        },
      );
      assert.deepEqual(
        await ok("GET", appearancePath, undefined, second.token),
        {
          theme: "dark",
          accentColor: "#71c1ff",
        },
      );
      assert.deepEqual(
        await ok("GET", appearancePath, undefined, admin.token),
        {
          theme: "system",
          accentColor: null,
        },
      );
      assert.equal(
        (await call("PATCH", appearancePath, { theme: "epsilon" }, login.token))
          .statusCode,
        400,
      );
      assert.equal(
        (
          await call(
            "PATCH",
            appearancePath,
            { accentColor: "green" },
            login.token,
          )
        ).statusCode,
        400,
      );

      const token = login.token,
        hash = (v: string) => createHash("sha256").update(v).digest("hex");
      for (const path of ["/api/auth/profile", "/api/auth/profile/photo"])
        assert.equal((await call("GET", path)).statusCode, 401);
      assert.equal(
        (await call("GET", "/api/people", undefined, token)).statusCode,
        200,
        "People grant permits account management",
      );
      assert.equal(
        (
          await call(
            "PUT",
            `/api/people/users/${other.id}`,
            {
              name: "hijacked",
              userType: "Admin",
              enabled: true,
              appAccess: [],
            },
            token,
          )
        ).statusCode,
        403,
      );
      assert.equal(
        (
          await call(
            "GET",
            `/api/people/users/${other.id}/photo`,
            undefined,
            token,
          )
        ).statusCode,
        404,
      );
      const listing = await ok("GET", "/api/people", undefined, token);
      const adminAccount = listing.users.find(
        (u: any) => u.userType === "Admin",
      );
      const regular = {
        name: "manageduser",
        userType: "User",
        enabled: true,
        appAccess: [],
        password: "managed-password-long",
      };
      assert.equal(
        (
          await call(
            "POST",
            "/api/people/users",
            { ...regular, userType: "Admin" },
            token,
          )
        ).statusCode,
        403,
      );
      const managed = await ok("POST", "/api/people/users", regular, token);
      await ok(
        "PUT",
        `/api/people/users/${managed.id}`,
        {
          ...regular,
          firstName: "Managed",
          password: "changed-password-long",
          enabled: false,
        },
        token,
      );
      for (const changes of [
        { name: "renamedadmin" },
        { firstName: "Changed" },
        { lastName: "Changed" },
        { password: "attack-password-long" },
        { enabled: false },
        { userType: "User" },
        { appAccess: ["people"] },
      ]) {
        const { id, photoVersion, ...values } = adminAccount;
        assert.equal(
          (
            await call(
              "PUT",
              `/api/people/users/${id}`,
              { ...values, ...changes },
              token,
            )
          ).statusCode,
          403,
        );
      }
      const group = await ok(
        "POST",
        "/api/people/groups",
        { name: "Band" },
        token,
      );
      const role = await ok(
        "POST",
        `/api/people/groups/${group.id}/roles`,
        { name: "Singer" },
        token,
      );
      await ok(
        "PUT",
        `/api/people/users/${adminAccount.id}/memberships`,
        [{ groupId: group.id, roleIds: [role.id] }],
        token,
      );
      const after = await ok("GET", "/api/people", undefined, token);
      assert.deepEqual(
        after.users.find((u: any) => u.id === adminAccount.id),
        adminAccount,
      );
      assert.deepEqual(
        after.members.find((m: any) => m.userId === adminAccount.id).roleIds,
        [role.id],
      );
      const outsider = await ok("POST", "/api/auth/login", {
        name: "otheruser",
        password: "other-password-long",
      });
      assert.equal(
        (await call("GET", "/api/people", undefined, outsider.token))
          .statusCode,
        403,
      );
      assert.equal(
        (await call("POST", "/api/people/users", regular, outsider.token))
          .statusCode,
        403,
      );
      assert.equal(
        (
          await call(
            "PUT",
            `/api/people/users/${adminAccount.id}/memberships`,
            [],
            outsider.token,
          )
        ).statusCode,
        403,
      );
      assert.equal(
        (
          await call(
            "PUT",
            `/api/people/users/${adminAccount.id}/memberships`,
            { memberships: [], enabled: false },
            token,
          )
        ).statusCode,
        400,
      );
      assert.equal(
        (
          await call(
            "PUT",
            "/api/settings/language",
            { defaultLanguage: "es" },
            token,
          )
        ).statusCode,
        403,
      );
      for (const field of [
        "id",
        "userType",
        "appAccess",
        "passwordHash",
        "photoData",
        "photoVersion",
      ]) {
        assert.equal(
          (
            await call(
              "PUT",
              "/api/auth/profile",
              {
                name: "volunteer",
                firstName: "Jamie",
                lastName: "Smith",
                [field]: other.id,
              },
              token,
            )
          ).statusCode,
          400,
        );
      }
      const saved = await ok(
        "PUT",
        "/api/auth/profile",
        { name: "newname", firstName: "  Jaime ", lastName: " Gómez " },
        token,
      );
      assert.equal(saved.id, owner.id);
      assert.equal(saved.firstName, "Jaime");
      assert.equal(saved.lastName, "Gómez");
      assert.equal(
        (await ok("GET", `/api/auth/profile?id=${other.id}`, undefined, token))
          .id,
        owner.id,
      );
      const current = await ok("GET", "/api/auth/me", undefined, token);
      assert.equal(current.name, "newname");
      assert.equal(current.firstName, "Jaime");
      assert.equal(current.userType, "User");
      assert.deepEqual(current.appAccess, ["people"]);
      const untouched = (
        await ok("GET", "/api/people", undefined, admin.token)
      ).users.find((u: any) => u.id === other.id);
      assert.equal(untouched.name, "otheruser");
      assert.equal(
        (
          await call(
            "PUT",
            "/api/auth/profile",
            { name: "admin", firstName: "", lastName: "" },
            token,
          )
        ).statusCode,
        409,
      );
      async function upload(bytes: Buffer, as = token) {
        const boundary = "profile-picture-test";
        return app!.inject({
          method: "POST",
          url: "/api/auth/profile/photo",
          headers: {
            authorization: `Bearer ${as}`,
            "content-type": `multipart/form-data; boundary=${boundary}`,
          },
          payload: Buffer.concat([
            Buffer.from(
              `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="photo.png"\r\nContent-Type: image/png\r\n\r\n`,
            ),
            bytes,
            Buffer.from(`\r\n--${boundary}--\r\n`),
          ]),
        });
      }
      const photo = await upload(png);
      assert.equal(photo.statusCode, 200, photo.body);
      const version = photo.json().photoVersion;
      assert.ok(version);
      const ownImage = await call(
        "GET",
        "/api/auth/profile/photo",
        undefined,
        token,
      );
      assert.equal(ownImage.statusCode, 200);
      assert.equal(ownImage.headers["content-type"], "image/jpeg");
      assert.deepEqual(
        [...ownImage.rawPayload.subarray(0, 3)],
        [255, 216, 255],
      );
      assert.match(
        String(ownImage.headers["cache-control"]),
        /private, no-store/,
      );
      assert.deepEqual(
        (
          await call(
            "GET",
            `/api/people/users/${owner.id}/photo`,
            undefined,
            admin.token,
          )
        ).rawPayload,
        ownImage.rawPayload,
      );
      assert.equal(
        (
          await call(
            "GET",
            `/api/people/users/${owner.id}/photo`,
            undefined,
            token,
          )
        ).statusCode,
        200,
      );
      const people = await ok("GET", "/api/people", undefined, admin.token);
      assert.equal(
        people.users.find((u: any) => u.id === owner.id).photoVersion,
        version,
      );
      assert.ok(!JSON.stringify(people).includes("photoData"));
      assert.ok(!JSON.stringify(people).includes("passwordHash"));
      assert.equal((await upload(Buffer.from("<svg></svg>"))).statusCode, 415);
      assert.equal((await upload(Buffer.from("invalid PNG"))).statusCode, 415);
      assert.equal(
        (await upload(Buffer.alloc(5 * 1024 * 1024 + 1))).statusCode,
        413,
      );
      assert.deepEqual(
        (await call("GET", "/api/auth/profile/photo", undefined, token))
          .rawPayload,
        ownImage.rawPayload,
        "failed upload preserves prior photo",
      );
      const replacement = await upload(png);
      assert.equal(replacement.statusCode, 200);
      assert.notEqual(replacement.json().photoVersion, version);
      await ok("DELETE", "/api/auth/profile/photo", undefined, token);
      assert.equal(
        (await call("GET", "/api/auth/profile/photo", undefined, token))
          .statusCode,
        404,
      );
      assert.equal(
        (await ok("GET", "/api/auth/me", undefined, token)).photoVersion,
        null,
      );

      const change = {
        currentPassword: "wrong-password-long",
        newPassword: "updated-password-long",
        confirmPassword: "updated-password-long",
      };
      assert.equal(
        (await call("POST", "/api/auth/password", change, token)).statusCode,
        400,
      );
      assert.equal(
        (
          await call(
            "POST",
            "/api/auth/password",
            {
              ...change,
              currentPassword: "original-password-long",
              confirmPassword: "different-password-long",
            },
            token,
          )
        ).statusCode,
        400,
      );
      assert.equal(
        (
          await call(
            "POST",
            "/api/auth/password",
            { ...change, id: other.id },
            token,
          )
        ).statusCode,
        400,
      );
      assert.equal(
        (await call("GET", "/api/auth/me", undefined, second.token)).statusCode,
        200,
      );
      const changed = await call(
        "POST",
        "/api/auth/password",
        { ...change, currentPassword: "original-password-long" },
        token,
      );
      assert.equal(changed.statusCode, 200, changed.body);
      const next = changed.json().token;
      assert.notEqual(next, token);
      assert.ok(changed.headers["set-cookie"]);
      assert.equal(
        (await call("GET", "/api/auth/me", undefined, token)).statusCode,
        401,
      );
      assert.equal(
        (await call("GET", "/api/auth/me", undefined, second.token)).statusCode,
        401,
      );
      assert.equal(
        (await call("GET", "/api/auth/me", undefined, next)).statusCode,
        200,
      );
      const active = await c.db
        .select()
        .from(slideSessions)
        .where(
          and(
            eq(slideSessions.operatorId, owner.id),
            eq(slideSessions.tokenHash, hash(next)),
          ),
        );
      assert.equal(active.length, 1);
      assert.equal(active[0].rememberMe, true);
      assert.equal(
        (
          await call("POST", "/api/auth/login", {
            name: "newname",
            password: "original-password-long",
          })
        ).statusCode,
        401,
      );
      assert.equal(
        (
          await call("POST", "/api/auth/login", {
            name: "newname",
            password: "updated-password-long",
          })
        ).statusCode,
        200,
      );
      assert.equal(
        (
          await call("POST", "/api/auth/login", {
            name: "otheruser",
            password: "other-password-long",
          })
        ).statusCode,
        200,
      );
      assert.equal(
        (await call("GET", "/api/auth/me", undefined, admin.token)).statusCode,
        200,
      );
      for (let i = 0; i < 5; i++)
        assert.equal(
          (await call("POST", "/api/auth/password", change, next)).statusCode,
          400,
        );
      assert.equal(
        (await call("POST", "/api/auth/password", change, next)).statusCode,
        429,
      );
      assert.equal(
        (
          await c.db
            .select()
            .from(slideOperators)
            .where(eq(slideOperators.id, owner.id))
        )[0].photoData,
        null,
      );
    } finally {
      await app?.close();
      await c?.close();
      if (created)
        await root.db.execute(sql`drop database ${sql.identifier(database)}`);
      await root.close();
      await rm(directory, { recursive: true, force: true });
    }
  },
);
