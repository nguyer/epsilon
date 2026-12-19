import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { connect } from "@church/database";
import { buildApp } from "../src/app.js";
test(
  "People bootstrap, app permissions, group roles, password reset and last Admin protection",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.NODE_ENV = "test";
    const root = connect(process.env.TEST_DATABASE_URL!),
      database = "people_test_" + randomUUID().replaceAll("-", ""),
      dir = await mkdtemp(join(tmpdir(), "people-test-"));
    let c: ReturnType<typeof connect> | undefined,
      app: Awaited<ReturnType<typeof buildApp>> | undefined,
      created = false;
    try {
      await root.db.execute(sql`CREATE DATABASE ${sql.identifier(database)}`);
      created = true;
      const url = new URL(process.env.TEST_DATABASE_URL!);
      url.pathname = "/" + database;
      c = connect(url.toString());
      await migrate(c.db, {
        migrationsFolder: fileURLToPath(
          new URL("../../../packages/database/drizzle", import.meta.url),
        ),
      });
      app = await buildApp(c.db, dir);
      const call = (
        method: any,
        url: string,
        payload?: unknown,
        token?: string,
      ) =>
        app!.inject({
          method,
          url,
          payload: payload as any,
          headers: token ? { authorization: `Bearer ${token}` } : {},
        });
      const ok = async (
        method: any,
        url: string,
        payload?: unknown,
        token?: string,
      ) => {
        const res = await call(method, url, payload, token);
        assert.ok(res.statusCode < 400, res.body);
        return res.json();
      };
      assert.equal((await ok("GET", "/api/auth/status")).setup, true);
      assert.equal((await call("GET", "/api/songs")).statusCode, 401);
      const a = await ok("POST", "/api/auth/register", {
          name: "admin",
          password: "admin-password-long",
        }),
        admin = a.token;
      assert.equal((await ok("GET", "/api/auth/status")).setup, false);
      assert.equal(
        (
          await call("POST", "/api/slides/auth/register", {
            name: "intruder",
            password: "intruder-password-long",
          })
        ).statusCode,
        403,
      );
      const self = await ok("GET", "/api/auth/me", undefined, admin);
      assert.equal(self.userType, "Admin");
      assert.equal(
        (
          await call(
            "DELETE",
            "/api/people/users/" + self.id.toUpperCase(),
            undefined,
            admin,
          )
        ).statusCode,
        403,
      );
      assert.equal(
        (
          await call(
            "PUT",
            `/api/people/users/${self.id}`,
            { name: "admin", userType: "User", appAccess: [], enabled: true },
            admin,
          )
        ).statusCode,
        409,
      );
      await ok(
        "PUT",
        `/api/people/users/${self.id}`,
        {
          name: self.name,
          firstName: "Admin",
          lastName: "Updated",
          userType: "Admin",
          enabled: true,
          appAccess: [],
          memberships: [],
        },
        admin,
      );
      assert.equal(
        (await call("GET", "/api/auth/me", undefined, admin)).statusCode,
        200,
      );
      assert.equal(
        (await call("GET", "/api/people", undefined, admin)).statusCode,
        200,
      );
      const user = await ok(
        "POST",
        "/api/people/users",
        {
          name: "volunteer",
          firstName: " Jamie ",
          lastName: "Smith",
          password: "volunteer-password",
          userType: "User",
          enabled: true,
          appAccess: ["slides", "people"],
        },
        admin,
      );
      assert.equal(user.firstName, "Jamie");
      assert.equal(user.lastName, "Smith");
      const savedNames = (
        await ok("GET", "/api/people", undefined, admin)
      ).users.find((u: any) => u.id === user.id);
      assert.equal(savedNames.firstName, "Jamie");
      assert.equal(savedNames.lastName, "Smith");
      let v = (
        await ok("POST", "/api/auth/login", {
          name: "volunteer",
          password: "volunteer-password",
          rememberMe: true,
        })
      ).token;
      assert.equal(
        (await call("DELETE", "/api/people/users/" + user.id, undefined, v))
          .statusCode,
        403,
      );
      assert.equal(
        (await call("GET", "/api/people", undefined, v)).statusCode,
        200,
      );
      assert.equal(
        (
          await call(
            "POST",
            "/api/people/users",
            {
              name: "escape",
              password: "long-password",
              userType: "Admin",
              appAccess: [],
              enabled: true,
            },
            v,
          )
        ).statusCode,
        403,
      );
      assert.equal(
        (await call("POST", "/api/songs", { title: "Not allowed" }, v))
          .statusCode,
        403,
      );
      const service = await ok(
        "POST",
        "/api/services",
        { title: "Test", serviceDate: "2026-11-22" },
        admin,
      );
      await ok(
        "PUT",
        "/api/settings/service-visibility",
        { allowAllServices: true },
        admin,
      );
      await ok(
        "PUT",
        "/api/auth/service-visibility",
        { showAllServices: true },
        v,
      );
      assert.equal(
        (await call("GET", `/api/slides/services/${service.id}`, undefined, v))
          .statusCode,
        200,
      );
      for (const [method, path, payload] of [
        [
          "POST",
          "/plan-items",
          { revision: 1, item: { kind: "prayer", title: "Prayer" } },
        ],
        ["PUT", "/plan-order", { revision: 1, itemIds: [] }],
        ["DELETE", "/plan-items/" + randomUUID(), { revision: 1 }],
      ] as const)
        assert.equal(
          (
            await call(
              method,
              `/api/slides/services/${service.id}${path}`,
              payload,
              v,
            )
          ).statusCode,
          403,
        );
      const group = await ok(
          "POST",
          "/api/people/groups",
          { name: "Band" },
          admin,
        ),
        other = await ok(
          "POST",
          "/api/people/groups",
          { name: "Pastoral Team" },
          admin,
        );
      await ok("POST", "/api/people/groups", { name: "a team" }, admin);
      await ok(
        "POST",
        `/api/people/groups/${group.id}/roles`,
        { name: "Z Singer" },
        admin,
      );
      await ok(
        "POST",
        `/api/people/groups/${group.id}/roles`,
        { name: "a Singer" },
        admin,
      );
      const sorted = await ok("GET", "/api/people", undefined, admin);
      assert.deepEqual(
        sorted.groups.map((g: any) => g.name),
        ["a team", "Band", "Pastoral Team"],
      );
      assert.deepEqual(
        sorted.roles.map((r: any) => r.name),
        ["a Singer", "Z Singer"],
      );
      const role = await ok(
        "POST",
        `/api/people/groups/${group.id}/roles`,
        { name: "Acoustic Guitar" },
        admin,
      );
      assert.equal(
        (
          await call(
            "PUT",
            `/api/people/users/${user.id}/memberships`,
            [{ groupId: other.id, roleIds: [role.id] }],
            admin,
          )
        ).statusCode,
        400,
      );
      await ok(
        "PUT",
        `/api/people/users/${user.id}/memberships`,
        [
          { groupId: group.id, roleIds: [role.id] },
          { groupId: other.id, roleIds: [] },
        ],
        admin,
      );
      let catalog = await ok("GET", "/api/people", undefined, admin);
      assert.equal(catalog.members.length, 2);
      assert.ok(!JSON.stringify(catalog.users).includes("passwordHash"));
      const renamePath = `/api/people/roles/${role.id}`;
      assert.equal(
        (await call("PUT", renamePath, { name: "Lead Guitar" })).statusCode,
        401,
      );
      assert.equal(
        (await call("PUT", renamePath, { name: "z Singer" }, v)).statusCode,
        409,
      );
      const renamed = await ok("PUT", renamePath, { name: " Lead Guitar " }, v);
      assert.deepEqual(renamed, { ...role, name: "Lead Guitar" });
      const afterRename = await ok("GET", "/api/people", undefined, admin);
      assert.deepEqual(afterRename.members, catalog.members);
      await ok("DELETE", renamePath, undefined, admin);
      catalog = await ok("GET", "/api/people", undefined, admin);
      assert.deepEqual(
        catalog.members.find((m: any) => m.groupId === group.id).roleIds,
        [],
      );
      await ok(
        "PUT",
        `/api/people/users/${user.id}`,
        {
          name: user.name,
          userType: "User",
          enabled: true,
          appAccess: ["slides", "plans"],
          password: "updated-password-long",
        },
        admin,
      );
      assert.equal(
        (await call("GET", "/api/auth/me", undefined, v)).statusCode,
        401,
      );
      assert.equal(
        (
          await call("POST", "/api/auth/login", {
            name: user.name,
            password: "volunteer-password",
          })
        ).statusCode,
        401,
      );
      v = (
        await ok("POST", "/api/auth/login", {
          name: user.name,
          password: "updated-password-long",
        })
      ).token;
      assert.equal(
        (
          await call(
            "POST",
            `/api/slides/services/${service.id}/plan-items`,
            {
              revision: service.revision,
              item: { kind: "prayer", title: "Prayer" },
            },
            v,
          )
        ).statusCode,
        201,
      );
      await ok(
        "PUT",
        `/api/people/users/${user.id}`,
        {
          name: user.name,
          userType: "User",
          enabled: false,
          appAccess: ["slides", "plans"],
        },
        admin,
      );
      assert.equal(
        (await call("GET", `/api/slides/services/${service.id}`, undefined, v))
          .statusCode,
        401,
      );
      assert.equal(
        (
          await call("POST", "/api/auth/login", {
            name: user.name,
            password: "updated-password-long",
          })
        ).statusCode,
        401,
      );
      assert.equal(
        (
          await call(
            "POST",
            "/api/people/users",
            {
              name: "rollback-user",
              password: "long-password-123",
              userType: "User",
              enabled: true,
              appAccess: [],
              memberships: [{ groupId: other.id, roleIds: [randomUUID()] }],
            },
            admin,
          )
        ).statusCode,
        400,
      );
      assert.equal(
        (await ok("GET", "/api/people", undefined, admin)).users.some(
          (u: any) => u.name === "rollback-user",
        ),
        false,
      );
      const accountPath = "/api/people/users/" + user.id;
      await ok(
        "PUT",
        accountPath,
        {
          name: user.name,
          userType: "User",
          appAccess: ["slides", "plans"],
          enabled: true,
        },
        admin,
      );
      const activeSession = (
        await ok("POST", "/api/auth/login", {
          name: user.name,
          password: "updated-password-long",
        })
      ).token;
      await ok("DELETE", accountPath, undefined, admin);
      const afterDeletion = await ok("GET", "/api/people", undefined, admin);
      assert.ok(
        !afterDeletion.users.some((u: { id: string }) => u.id === user.id),
      );
      assert.ok(
        !afterDeletion.members.some(
          (m: { userId: string }) => m.userId === user.id,
        ),
      );
      assert.equal(
        (await call("GET", "/api/auth/me", undefined, activeSession))
          .statusCode,
        401,
      );
      assert.equal(
        (await call("DELETE", accountPath, undefined, admin)).statusCode,
        404,
      );
      const security = "/api/settings/security";
      const policyUser = {
        name: "policytest",
        userType: "User",
        enabled: true,
        appAccess: ["people"],
      };
      assert.deepEqual(await ok("GET", security, undefined, admin), {
        minimumPasswordLength: 8,
      });
      const createUser = (password: string) =>
        call("POST", "/api/people/users", { ...policyUser, password }, admin);
      assert.equal((await createUser("1234567")).statusCode, 400);
      const createdUser = await createUser("12345678");
      assert.equal(createdUser.statusCode, 201);
      const path = "/api/people/users/" + createdUser.json().id;
      const setMinimum = (minimumPasswordLength: number, token = admin) =>
        call("PUT", security, { minimumPasswordLength }, token);
      for (const invalid of [0, 8.5, 201])
        assert.equal((await setMinimum(invalid)).statusCode, 400);
      assert.equal((await setMinimum(12)).statusCode, 200);
      assert.equal(
        (await ok("GET", security, undefined, admin)).minimumPasswordLength,
        12,
      );
      await ok("PUT", path, { ...policyUser, firstName: "Updated" }, admin);
      const login = await ok("POST", "/api/auth/login", {
        name: policyUser.name,
        password: "12345678",
      });
      assert.equal(
        (await call("GET", security, undefined, login.token)).statusCode,
        403,
      );
      assert.equal((await setMinimum(1, login.token)).statusCode, 403);
      const tooShort = "12345678901";
      assert.equal(
        (
          await call(
            "POST",
            "/api/people/users",
            { ...policyUser, name: "another", password: tooShort },
            admin,
          )
        ).statusCode,
        400,
      );
      assert.equal(
        (await call("PUT", path, { ...policyUser, password: tooShort }, admin))
          .statusCode,
        400,
      );
      const changePassword = (password: string) =>
        call(
          "POST",
          "/api/auth/password",
          {
            currentPassword: "12345678",
            newPassword: password,
            confirmPassword: password,
          },
          login.token,
        );
      const rejected = await changePassword(tooShort);
      assert.equal(rejected.statusCode, 400);
      assert.match(rejected.json().message, /12/);
      assert.equal((await changePassword("123456789012")).statusCode, 200);

      const cookieLogin = await call("POST", "/api/auth/login", {
        name: "admin",
        password: "admin-password-long",
      });
      const cookie = String(cookieLogin.headers["set-cookie"]).split(";")[0];
      assert.equal(
        (await app.inject({ url: "/api/people", headers: { cookie } }))
          .statusCode,
        200,
      );
      await app.inject({
        method: "POST",
        url: "/api/auth/logout",
        headers: { cookie },
      });
      assert.equal(
        (await app.inject({ url: "/api/people", headers: { cookie } }))
          .statusCode,
        401,
      );
    } finally {
      await app?.close();
      await c?.close();
      if (created)
        await root.db.execute(sql`DROP DATABASE ${sql.identifier(database)}`);
      await root.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
