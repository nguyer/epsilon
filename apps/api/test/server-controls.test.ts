import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  connect,
  services,
  slideOperators,
  peopleGroups,
  groupRoles,
  serviceGroups,
  serviceAssignments,
  systemSettings,
} from "@church/database";
import { eq, inArray } from "drizzle-orm";
import { initializeChurchName } from "../src/modules/server-controls.js";
import { buildApp } from "./auth-fixture.js";

test(
  "server controls enforce password changes, configurable service visibility and public logo reads",
  {
    skip: !process.env.TEST_DATABASE_URL,
  },
  async () => {
    process.env.NODE_ENV = "test";
    const connection = connect(process.env.TEST_DATABASE_URL!);
    const db = connection.db;
    const dir = await mkdtemp(join(tmpdir(), "epsilon-server-controls-"));
    const app = await buildApp(db, dir);
    const fixture = randomUUID().slice(0, 12);
    const serviceIds: string[] = [];
    let groupId: string | undefined;
    const [initialSettings] = await db
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.id, "church"));
    try {
      const input = {
        name: "user-" + fixture,
        userType: "User",
        appAccess: ["charts", "slides"],
        enabled: true,
        password: "initial-password",
      };
      const create = await app.inject({
        method: "POST",
        url: "/api/people/users",
        payload: input,
        // The fixture registers an Admin separately for calls outside the library and planning routes.
        headers: await adminHeaders(),
      });
      assert.equal(create.statusCode, 201, create.body);
      const userId = create.json().id;
      async function adminHeaders() {
        const response = await app.inject({
          method: "POST",
          url: "/api/slides/auth/register",
          payload: {
            name: "admin-" + fixture,
            password: "fixture-admin-password",
          },
        });
        assert.equal(response.statusCode, 201, response.body);
        return { authorization: "Bearer " + response.json().token };
      }
      const adminLogin = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: {
          name: "admin-" + fixture,
          password: "fixture-admin-password",
        },
      });
      const admin = { authorization: "Bearer " + adminLogin.json().token };
      async function login(password: string) {
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/login",
          payload: { name: input.name, password },
        });
        assert.equal(response.statusCode, 200, response.body);
        return { authorization: "Bearer " + response.json().token };
      }
      const initial = await login(input.password);
      const setName = (headers: typeof admin, churchName: string) =>
        app.inject({
          method: "PUT",
          url: "/api/settings/church-name",
          headers,
          payload: { churchName },
        });
      const readName = async () =>
        (
          await app.inject({
            method: "GET",
            url: "/api/auth/me",
            headers: initial,
          })
        ).json().churchName;
      await db
        .update(systemSettings)
        .set({ churchName: null })
        .where(eq(systemSettings.id, "church"));
      await initializeChurchName(db, " First church ");
      assert.equal(await readName(), "First church");
      assert.equal((await setName(initial, "Other")).statusCode, 403);
      assert.equal((await setName(admin, "a".repeat(121))).statusCode, 400);
      assert.equal((await setName(admin, " Iglesia central ")).statusCode, 200);
      await initializeChurchName(db, "First church");
      assert.equal(await readName(), "Iglesia central");
      assert.equal((await setName(admin, "  ")).statusCode, 200);
      await initializeChurchName(db, "First church");
      assert.equal(await readName(), "");
      const reset = await app.inject({
        method: "PUT",
        url: "/api/people/users/" + userId,
        headers: admin,
        payload: {
          ...input,
          password: "temporary-password",
          mustChangePassword: true,
        },
      });
      assert.equal(reset.statusCode, 200, reset.body);
      assert.equal(
        (await app.inject({ url: "/api/auth/me", headers: initial }))
          .statusCode,
        401,
      );
      const limited = await login("temporary-password");
      assert.equal(
        (await app.inject({ url: "/api/auth/me", headers: limited })).json()
          .mustChangePassword,
        true,
      );
      assert.equal(
        (await app.inject({ url: "/api/services", headers: limited }))
          .statusCode,
        403,
      );
      assert.equal(
        (await app.inject({ url: "/api/auth/profile", headers: limited }))
          .statusCode,
        403,
      );
      const complete = await app.inject({
        method: "POST",
        url: "/api/auth/password",
        headers: limited,
        payload: {
          currentPassword: "temporary-password",
          newPassword: "replacement-password",
          confirmPassword: "replacement-password",
        },
      });
      assert.equal(complete.statusCode, 200, complete.body);
      const regular = { authorization: "Bearer " + complete.json().token };
      assert.equal(
        (await app.inject({ url: "/api/auth/me", headers: regular })).json()
          .mustChangePassword,
        false,
      );

      const [assigned, other] = await db
        .insert(services)
        .values([
          { title: "Assigned", serviceDate: "2099-12-01" },
          { title: "Other", serviceDate: "2099-12-02" },
        ])
        .returning();
      serviceIds.push(assigned.id, other.id);
      const [group] = await db
        .insert(peopleGroups)
        .values({ name: fixture })
        .returning();
      groupId = group.id;
      const [role] = await db
        .insert(groupRoles)
        .values({ groupId, name: fixture })
        .returning();
      const [serviceGroup] = await db
        .insert(serviceGroups)
        .values({ serviceId: assigned.id, groupId })
        .returning();
      await db
        .insert(serviceAssignments)
        .values({ serviceGroupId: serviceGroup.id, roleId: role.id, userId });
      const setting = "/api/settings/service-visibility";
      const preference = "/api/auth/service-visibility";
      const allow = (value: boolean, headers = admin) =>
        app.inject({
          method: "PUT",
          url: setting,
          headers,
          payload: { allowAllServices: value },
        });
      const list = async (headers: { authorization: string }, view = "") => {
        const resp = await app.inject({ url: "/api/services" + view, headers });
        assert.equal(resp.statusCode, 200, resp.body);
        return resp
          .json<{ id: string }[]>()
          .filter(({ id }) => serviceIds.includes(id))
          .map(({ id }) => id);
      };
      await allow(false);
      assert.equal((await allow(true, regular)).statusCode, 403);
      assert.deepEqual(await list(regular), [assigned.id]);
      assert.equal(
        (
          await app.inject({
            url: "/api/slides/services/" + other.id,
            headers: regular,
          })
        ).statusCode,
        404,
      );
      assert.equal(
        (
          await app.inject({
            url: "/api/services/" + other.id,
            headers: regular,
          })
        ).statusCode,
        404,
      );
      assert.equal((await list(admin)).length, 2);
      assert.equal((await allow(true)).statusCode, 200);
      assert.deepEqual(await list(regular), [assigned.id]);
      const show = (value: boolean) =>
        app.inject({
          method: "PUT",
          url: preference,
          headers: regular,
          payload: { showAllServices: value },
        });
      assert.equal((await show(true)).statusCode, 200);
      assert.equal((await list(regular, "?view=charts")).length, 2);
      assert.deepEqual(await list(regular), [assigned.id]);
      assert.equal(
        (
          await app.inject({
            url: "/api/services/" + other.id,
            headers: regular,
          })
        ).statusCode,
        404,
      );
      assert.equal(
        (
          await app.inject({
            url: "/api/services/" + other.id + "?view=charts",
            headers: regular,
          })
        ).statusCode,
        200,
      );
      assert.equal((await allow(false)).statusCode, 200);
      assert.deepEqual(await list(regular), [assigned.id]);
      assert.equal((await show(true)).statusCode, 403);

      const svg =
        '<svg xmlns="http://www.w3.org/2000/svg"><script>bad()</script><rect width="5" height="5"/></svg>';
      const putLogo = (headers: { authorization: string }, dark = false) =>
        app.inject({
          method: "PUT",
          url: "/api/settings/branding" + (dark ? "?theme=dark" : ""),
          headers: {
            ...headers,
            "content-type": "multipart/form-data; boundary=epsilon-logo",
          },
          payload: Buffer.from(
            '--epsilon-logo\r\nContent-Disposition: form-data; name="file"; filename="logo.svg"\r\nContent-Type: image/svg+xml\r\n\r\n' +
              (dark ? svg.replace("rect", "circle") : svg) +
              "\r\n--epsilon-logo--\r\n",
          ),
        });
      assert.equal((await putLogo(regular)).statusCode, 403);
      const uploaded = await putLogo(admin);
      assert.equal(uploaded.statusCode, 200, uploaded.body);
      assert.equal((await app.inject("/api/auth/status")).json().hasLogo, true);
      const logo = await app.inject("/api/auth/logo");
      assert.equal(logo.statusCode, 200);
      assert.match(String(logo.headers["content-type"]), /image\/svg\+xml/);
      assert.doesNotMatch(logo.body, /script|bad\(/);
      assert.equal((await putLogo(regular, true)).statusCode, 403);
      assert.equal((await putLogo(admin, true)).statusCode, 200);
      assert.equal(
        (await app.inject("/api/auth/status")).json().hasDarkLogo,
        true,
      );
      const dark = await app.inject("/api/auth/logo?theme=dark");
      assert.match(dark.body, /circle/);
      assert.doesNotMatch(dark.body, /script|bad\(/);
      assert.equal(
        (
          await app.inject({
            method: "DELETE",
            url: "/api/settings/branding?theme=dark",
            headers: admin,
          })
        ).statusCode,
        200,
      );
      assert.equal(
        (await app.inject("/api/auth/status")).json().hasDarkLogo,
        false,
      );
      assert.equal((await app.inject("/api/auth/logo")).body, logo.body);

      const storage = (headers: typeof admin, url = "/api/media/storage") =>
        app.inject({ url, headers });
      assert.equal((await storage(regular)).statusCode, 403);
      assert.equal(
        (await storage(regular, "/api/media/capacity")).statusCode,
        403,
      );
      const oldLimit = process.env.MEDIA_QUOTA_BYTES;
      try {
        delete process.env.MEDIA_QUOTA_BYTES;
        assert.deepEqual((await storage(admin, "/api/media/capacity")).json(), {
          quotaBytes: null,
        });
        process.env.MEDIA_QUOTA_BYTES = "1000000000";
        const summary = (await storage(admin)).json();
        assert.equal(summary.quotaBytes, 1e9);
        assert.equal(
          Object.values<number>(summary.categories).reduce((a, b) => a + b, 0),
          summary.usedBytes,
        );
        assert.deepEqual((await storage(admin, "/api/media/capacity")).json(), {
          quotaBytes: 1e9,
          usedBytes: summary.usedBytes,
        });
      } finally {
        if (oldLimit === undefined) delete process.env.MEDIA_QUOTA_BYTES;
        else process.env.MEDIA_QUOTA_BYTES = oldLimit;
      }
    } finally {
      await app.close();
      if (serviceIds.length)
        await db.delete(services).where(inArray(services.id, serviceIds));
      if (groupId)
        await db.delete(peopleGroups).where(eq(peopleGroups.id, groupId));
      await db
        .delete(slideOperators)
        .where(
          inArray(slideOperators.name, ["user-" + fixture, "admin-" + fixture]),
        );
      await db.delete(systemSettings).where(eq(systemSettings.id, "church"));
      if (initialSettings)
        await db.insert(systemSettings).values(initialSettings);
      await connection.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
