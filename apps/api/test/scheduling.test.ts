import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { eq, inArray, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { connect, slideOperators, slideSessions } from "@church/database";
import { staffingStatus } from "@church/planning-model";
import { buildApp } from "../src/app.js";
import { serviceHasEnded, serviceEndTime } from "../src/modules/scheduling.js";
test(
  "scheduling photos are available to Plans without People access",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    const c = connect(process.env.TEST_DATABASE_URL!);
    const dir = await mkdtemp(join(tmpdir(), "scheduling-photo-test-"));
    const users: string[] = [];
    let app: Awaited<ReturnType<typeof buildApp>> | undefined;
    async function account(appAccess: string[]) {
      const token = randomBytes(24).toString("hex");
      const [user] = await c.db
        .insert(slideOperators)
        .values({
          name: "staffing-image-" + token.slice(0, 12),
          passwordHash: "fixture",
          appAccess,
        })
        .returning({ id: slideOperators.id });
      users.push(user.id);
      await c.db.insert(slideSessions).values({
        operatorId: user.id,
        tokenHash: createHash("sha256").update(token).digest("hex"),
        expiresAt: new Date(Date.now() + 600000),
      });
      return { id: user.id, headers: { authorization: "Bearer " + token } };
    }
    try {
      app = await buildApp(c.db, dir);
      const planner = await account(["plans"]);
      const outsider = await account(["charts"]);
      const version = randomUUID();
      const photoData = Buffer.from([255, 216, 255]);
      await c.db
        .update(slideOperators)
        .set({ photoData, photoVersion: version })
        .where(eq(slideOperators.id, outsider.id));
      const directory = await app.inject({
        url: "/api/scheduling/directory",
        headers: planner.headers,
      });
      assert.equal(directory.statusCode, 200);
      assert.equal(
        directory
          .json()
          .users.find(({ id }: { id: string }) => id === outsider.id)
          .photoVersion,
        version,
      );
      const url = "/api/scheduling/users/" + outsider.id + "/photo";
      assert.equal((await app.inject(url)).statusCode, 401);
      assert.equal(
        (await app.inject({ url, headers: outsider.headers })).statusCode,
        403,
      );
      const photo = await app.inject({ url, headers: planner.headers });
      assert.equal(photo.statusCode, 200);
      assert.deepEqual(photo.rawPayload, photoData);
      assert.equal(
        (
          await app.inject({
            url: "/api/people/users/" + outsider.id + "/photo",
            headers: planner.headers,
          })
        ).statusCode,
        403,
      );
      await c.db
        .update(slideOperators)
        .set({ enabled: false })
        .where(eq(slideOperators.id, outsider.id));
      assert.equal(
        (await app.inject({ url, headers: planner.headers })).statusCode,
        404,
      );
    } finally {
      await app?.close();
      if (users.length)
        await c.db
          .delete(slideOperators)
          .where(inArray(slideOperators.id, users));
      await c.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
test("staffing summaries prioritize declines, missing people, confirmations, and empty requirements", () => {
  const confirmed = { userId: randomUUID(), status: "Confirmed" };
  assert.equal(staffingStatus([]), "empty");
  assert.equal(staffingStatus([confirmed]), "confirmed");
  assert.equal(
    staffingStatus([confirmed, { ...confirmed, status: "Unconfirmed" }]),
    "unconfirmed",
  );
  assert.equal(
    staffingStatus([confirmed, { userId: null, status: "Confirmed" }]),
    "unassigned",
  );
  assert.equal(
    staffingStatus([
      { userId: null, status: "Unconfirmed" },
      { ...confirmed, status: "Declined" },
    ]),
    "declined",
  );
});
test("dashboard expiry uses scheduled end time, including midnight crossings and undated templates", () => {
  const service = { serviceDate: "2030-06-01", startTime: "23:30" };
  assert.equal(
    serviceHasEnded(service, 90, new Date("2030-06-02T00:59:59")),
    false,
  );
  assert.equal(
    serviceHasEnded(service, 90, new Date("2030-06-02T01:00:00")),
    true,
  );
  assert.equal(
    serviceEndTime({ ...service, startTime: null }, 0).getTime(),
    new Date("2030-06-02T00:00:00").getTime(),
  );
  assert.equal(
    serviceEndTime(service, 0).getTime(),
    new Date("2030-06-02T00:00:00").getTime(),
  );
  assert.equal(
    serviceHasEnded({ serviceDate: null, startTime: null }, 0),
    true,
  );
});
test(
  "service staffing, template requirements, owned responses, concurrency, and status lifecycle",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.NODE_ENV = "test";
    const root = connect(process.env.TEST_DATABASE_URL!),
      database = "scheduling_test_" + randomUUID().replaceAll("-", ""),
      directory = await mkdtemp(join(tmpdir(), "scheduling-test-"));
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
        const res = await call(method, path, payload, token);
        assert.ok(res.statusCode < 400, `${method} ${path}: ${res.body}`);
        return res.json();
      };
      const admin = await ok("POST", "/api/auth/register", {
        name: "admin",
        password: "admin-password-long",
      });
      const person = async (name: string, appAccess: string[]) => {
        const user = await ok(
          "POST",
          "/api/people/users",
          {
            name,
            userType: "User",
            appAccess,
            enabled: true,
            password: "volunteer-password-long",
          },
          admin.token,
        );
        const login = await ok("POST", "/api/auth/login", {
          name,
          password: "volunteer-password-long",
        });
        return { ...user, token: login.token };
      };
      const planner = await person("planner", ["plans"]),
        singer = await person("singer", []),
        alternate = await person("alternate", []),
        outsider = await person("outsider", ["slides", "people"]);
      const group = await ok(
        "POST",
        "/api/people/groups",
        { name: "Band" },
        admin.token,
      );
      const role = await ok(
        "POST",
        `/api/people/groups/${group.id}/roles`,
        { name: "Singer" },
        admin.token,
      );
      const otherGroup = await ok(
        "POST",
        "/api/people/groups",
        { name: "Welcome Team" },
        admin.token,
      );
      const otherRole = await ok(
        "POST",
        `/api/people/groups/${otherGroup.id}/roles`,
        { name: "Greeter" },
        admin.token,
      );
      for (const user of [singer, alternate])
        await ok(
          "PUT",
          `/api/people/users/${user.id}/memberships`,
          [{ groupId: group.id, roleIds: [role.id] }],
          admin.token,
        );
      const type = await ok(
        "POST",
        "/api/service-types",
        { name: "Sunday worship" },
        admin.token,
      );
      let template = await ok(
        "POST",
        "/api/services",
        {
          title: "Weekly worship",
          isTemplate: true,
          serviceDate: null,
          serviceTypeId: type.id,
          startTime: "10:00",
        },
        planner.token,
      );
      template = await ok(
        "POST",
        `/api/services/${template.id}/items`,
        {
          revision: template.revision,
          item: { kind: "message", title: "Message", durationMinutes: 60 },
        },
        planner.token,
      );
      let staffing = await ok(
        "PUT",
        `/api/services/${template.id}/staffing/groups`,
        { revision: template.revision, groupIds: [group.id, otherGroup.id] },
        planner.token,
      );
      staffing = await ok(
        "POST",
        `/api/services/${template.id}/staffing/slots`,
        {
          revision: staffing.revision,
          groupId: group.id,
          roleId: role.id,
        },
        planner.token,
      );
      assert.equal(
        (
          await call(
            "POST",
            `/api/services/${template.id}/staffing/slots`,
            {
              revision: staffing.revision,
              groupId: group.id,
              roleId: otherRole.id,
            },
            planner.token,
          )
        ).statusCode,
        400,
      );
      let service = await ok(
        "POST",
        "/api/services",
        {
          title: "Next worship",
          serviceDate: "2099-06-01",
          serviceTypeId: type.id,
          templateId: template.id,
        },
        planner.token,
      );
      const outputTheme = await ok(
        "POST",
        "/api/slides/themes",
        {
          name: "Stream lyrics",
          style: { fontSize: 36, verticalAlign: "bottom" },
        },
        admin.token,
      );
      const outputPath = `/api/service-types/${type.id}/slide-outputs`;
      const outputs = [
        {
          id: "stream",
          kind: "audience",
          name: "Stream",
          themeId: outputTheme.id,
          chromaKey: "#00ff00",
          muted: true,
        },
      ];
      const changeOutputs = (token: string, value = outputs) =>
        call(
          "PUT",
          outputPath,
          { revision: type.revision, outputs: value },
          token,
        );
      assert.equal((await changeOutputs(outsider.token)).statusCode, 403);
      assert.equal(
        (await changeOutputs(planner.token, [...outputs, ...outputs]))
          .statusCode,
        400,
      );
      const legacyOutputs = outputs.map((output) => ({
        ...output,
        verticalAlign: "top",
      }));
      assert.equal(
        (await changeOutputs(planner.token, legacyOutputs)).statusCode,
        200,
      );
      assert.equal((await changeOutputs(planner.token)).statusCode, 409);
      for (const id of [service.id, template.id]) {
        const room = await ok(
          "GET",
          `/api/slides/services/${id}`,
          undefined,
          admin.token,
        );
        assert.deepEqual(room.outputs, outputs);
        assert.equal(room.outputThemes[outputTheme.id].fontSize, 36);
        const publicOutput = await ok("GET", `/api/slides/output/${id}`);
        assert.deepEqual(publicOutput.outputs, outputs);
        assert.equal(
          publicOutput.outputThemes[outputTheme.id].verticalAlign,
          "bottom",
        );
      }
      const announcementsTheme = await ok(
        "POST",
        "/api/slides/themes",
        { name: "Announcements", style: { fontSize: 52 } },
        admin.token,
      );
      const firstItem = service.items[0];
      const slideId = randomUUID();
      const itemPath = `/api/slides/services/${service.id}/items/${firstItem.id}`;
      const roomBefore = await ok(
        "GET",
        `/api/slides/services/${service.id}`,
        undefined,
        admin.token,
      );
      const originalItem = roomBefore.items[0];
      const document = await ok(
        "PUT",
        itemPath,
        {
          revision: originalItem.record.revision,
          sourceHash: originalItem.sourceHash,
          data: {
            slides: [{ id: slideId, text: "First line\nSecond line" }],
            style: { fontSize: 60 },
          },
        },
        admin.token,
      );
      await ok(
        "PUT",
        `/api/slides/services/${service.id}/live`,
        {
          revision: roomBefore.live.revision,
          itemId: firstItem.id,
          slideId,
          itemRevision: document.revision,
          sourceHash: originalItem.sourceHash,
        },
        admin.token,
      );
      const overridePath = itemPath + "/output-themes";
      assert.equal(
        (
          await call(
            "PUT",
            overridePath,
            {
              revision: 0,
              overrides: { "missing-output": announcementsTheme.id },
            },
            admin.token,
          )
        ).statusCode,
        400,
      );
      const overrides = { stream: announcementsTheme.id };
      const override = await ok(
        "PUT",
        overridePath,
        { revision: 0, overrides },
        admin.token,
      );
      assert.equal(
        (
          await call(
            "PUT",
            overridePath,
            { revision: 0, overrides },
            admin.token,
          )
        ).statusCode,
        409,
      );
      const liveOverride = await ok("GET", `/api/slides/output/${service.id}`);
      assert.equal(
        liveOverride.output.outputThemeOverrides.stream.fontSize,
        52,
      );
      assert.equal(liveOverride.output.text, "First line\nSecond line");
      assert.equal(liveOverride.output.style.fontSize, 60);

      const duplicateOverrideItem = await ok(
        "POST",
        `/api/services/${service.id}/items/${firstItem.id}/duplicate`,
        { revision: service.revision },
        planner.token,
      );
      service = duplicateOverrideItem;
      const roomAfterCopy = await ok(
        "GET",
        `/api/slides/services/${service.id}`,
        undefined,
        admin.token,
      );
      assert.equal(roomAfterCopy.items.length, 2);
      assert.deepEqual(roomAfterCopy.items[1].outputThemeOverrides, overrides);
      await ok(
        "DELETE",
        `/api/services/${service.id}/items/${roomAfterCopy.items[1].id}`,
        { revision: service.revision },
        planner.token,
      );
      service = await ok(
        "GET",
        `/api/services/${service.id}`,
        undefined,
        planner.token,
      );

      await ok(
        "PUT",
        overridePath,
        { revision: override.revision, overrides: {} },
        admin.token,
      );
      const liveWithoutOverride = await ok(
        "GET",
        `/api/slides/output/${service.id}`,
      );
      assert.equal(liveWithoutOverride.output.outputThemeOverrides, undefined);
      assert.equal(liveWithoutOverride.outputs[0].themeId, outputTheme.id);
      await ok(
        "DELETE",
        `/api/slides/themes/${outputTheme.id}`,
        { revision: outputTheme.revision },
        admin.token,
      );
      const publicOutput = await ok("GET", `/api/slides/output/${service.id}`);
      assert.equal(publicOutput.outputs[0].themeId, undefined);
      assert.deepEqual(publicOutput.outputThemes, {});
      let state = await ok(
        "GET",
        `/api/services/${service.id}/staffing`,
        undefined,
        planner.token,
      );
      assert.equal(state.groups.length, 2);
      assert.equal(state.slots.length, 1);
      assert.notEqual(state.slots[0].id, staffing.slots[0].id);
      assert.equal("itemId" in state.slots[0], false);
      assert.equal(state.slots[0].userId, null);
      assert.equal(service.staffingStatus, "unassigned");
      assert.equal(
        (
          await call(
            "GET",
            "/api/scheduling/directory",
            undefined,
            outsider.token,
          )
        ).statusCode,
        403,
      );
      assert.equal(
        (
          await call(
            "GET",
            `/api/services/${service.id}/staffing`,
            undefined,
            outsider.token,
          )
        ).statusCode,
        403,
      );
      assert.equal(
        (
          await call(
            "POST",
            `/api/services/${service.id}/staffing/slots`,
            { revision: state.revision, groupId: group.id, roleId: role.id },
            outsider.token,
          )
        ).statusCode,
        403,
      );
      const directoryData = await ok(
        "GET",
        "/api/scheduling/directory",
        undefined,
        planner.token,
      );
      assert.ok(!JSON.stringify(directoryData).includes("passwordHash"));
      assert.equal(
        (
          await call(
            "PUT",
            `/api/services/${service.id}/staffing/slots/${state.slots[0].id}`,
            { revision: state.revision, userId: outsider.id },
            planner.token,
          )
        ).statusCode,
        400,
      );
      assert.equal(
        (
          await call(
            "POST",
            `/api/services/${service.id}/staffing/slots`,
            {
              revision: state.revision,
              groupId: group.id,
              roleId: role.id,
              itemId: template.items[0].id,
            },
            planner.token,
          )
        ).statusCode,
        400,
      );
      const slotId = state.slots[0].id;
      state = await ok(
        "PUT",
        `/api/services/${service.id}/staffing/slots/${slotId}`,
        { revision: state.revision, userId: singer.id },
        planner.token,
      );
      assert.equal(state.slots[0].status, "Unconfirmed");
      const plans = "/api/services?archived=all&templates=include";
      const servicePath = `/api/services/${service.id}`;
      const listedPlans = (token: string) =>
        ok("GET", plans, undefined, token) as Promise<{ id: string }[]>;
      assert.deepEqual(
        (await listedPlans(singer.token)).map(({ id }) => id),
        [service.id],
      );
      assert.deepEqual(await listedPlans(alternate.token), []);
      for (const editor of [planner, admin]) {
        assert.ok(
          (await listedPlans(editor.token)).some(
            ({ id }) => id === template.id,
          ),
        );
        assert.equal(
          (await ok("GET", servicePath, undefined, editor.token)).id,
          service.id,
        );
      }
      assert.equal(
        (await ok("GET", servicePath, undefined, singer.token)).id,
        service.id,
      );
      assert.equal(
        (await call("GET", servicePath, undefined, outsider.token)).statusCode,
        404,
      );
      assert.equal(
        (await call("GET", plans, undefined, "invalid-session")).statusCode,
        401,
      );
      assert.equal(
        (
          await call(
            "GET",
            "/api/services?view=charts",
            undefined,
            singer.token,
          )
        ).statusCode,
        403,
      );
      assert.equal(
        (await call("POST", `${servicePath}/items`, {}, singer.token))
          .statusCode,
        403,
      );
      assert.equal(
        (await call("PUT", servicePath, {}, singer.token)).statusCode,
        403,
      );
      assert.equal(
        (await call("GET", `${servicePath}/staffing`, undefined, singer.token))
          .statusCode,
        403,
      );
      const status = async () =>
        (
          await ok(
            "GET",
            `/api/services/${service.id}`,
            undefined,
            planner.token,
          )
        ).staffingStatus;
      assert.equal(await status(), "unconfirmed");
      assert.equal(
        (await ok("GET", "/api/services", undefined, planner.token)).find(
          (s: any) => s.id === service.id,
        ).staffingStatus,
        "unconfirmed",
      );
      let mine = await ok(
        "GET",
        "/api/auth/assignments",
        undefined,
        singer.token,
      );
      assert.equal(mine.length, 1);
      assert.equal(mine[0].roleName, "Singer");
      const previousAssignment = mine[0];
      await ok(
        "PUT",
        `/api/people/roles/${role.id}`,
        { name: "Lead Singer" },
        admin.token,
      );
      mine = await ok("GET", "/api/auth/assignments", undefined, singer.token);
      assert.deepEqual(mine, [
        { ...previousAssignment, roleName: "Lead Singer" },
      ]);
      assert.equal("itemTitle" in mine[0], false);
      assert.deepEqual(
        await ok("GET", "/api/auth/assignments", undefined, alternate.token),
        [],
      );
      assert.equal(
        (await call("GET", "/api/auth/assignments")).statusCode,
        401,
      );
      assert.equal(
        (
          await call(
            "PUT",
            `/api/auth/assignments/${slotId}`,
            { revision: mine[0].revision, status: "Confirmed" },
            alternate.token,
          )
        ).statusCode,
        404,
      );
      assert.equal(
        (
          await call(
            "PUT",
            `/api/auth/assignments/${slotId}`,
            {
              revision: mine[0].revision,
              status: "Confirmed",
              userId: singer.id,
            },
            singer.token,
          )
        ).statusCode,
        400,
      );
      const oldRevision = mine[0].revision;
      mine = await ok(
        "PUT",
        `/api/auth/assignments/${slotId}`,
        { revision: oldRevision, status: "Declined" },
        singer.token,
      );
      assert.equal(mine.length, 1);
      assert.equal(mine[0].status, "Declined");
      assert.equal(await status(), "declined");
      assert.equal(
        (
          await call(
            "PUT",
            `/api/auth/assignments/${slotId}`,
            { revision: oldRevision, status: "Confirmed" },
            singer.token,
          )
        ).statusCode,
        409,
      );
      mine = await ok(
        "PUT",
        `/api/auth/assignments/${slotId}`,
        { revision: mine[0].revision, status: "Confirmed" },
        singer.token,
      );
      assert.equal(mine.length, 1);
      assert.equal(mine[0].status, "Confirmed");
      assert.equal(await status(), "confirmed");
      // A planner cannot overwrite a response with an older service revision.
      assert.equal(
        (
          await call(
            "PUT",
            `/api/services/${service.id}/staffing/slots/${slotId}`,
            { revision: state.revision, userId: alternate.id },
            planner.token,
          )
        ).statusCode,
        409,
      );
      state = await ok(
        "GET",
        `/api/services/${service.id}/staffing`,
        undefined,
        planner.token,
      );
      state = await ok(
        "PUT",
        `/api/services/${service.id}/staffing/slots/${slotId}`,
        { revision: state.revision, userId: alternate.id },
        planner.token,
      );
      assert.equal(state.slots[0].status, "Unconfirmed");
      assert.equal(
        (
          await call(
            "PUT",
            `/api/auth/assignments/${slotId}`,
            { revision: mine[0].revision, status: "Declined" },
            singer.token,
          )
        ).statusCode,
        404,
      );
      assert.deepEqual(
        await ok("GET", "/api/auth/assignments", undefined, singer.token),
        [],
      );
      assert.equal(
        (await ok("GET", "/api/auth/assignments", undefined, alternate.token))
          .length,
        1,
      );
      service = await ok(
        "GET",
        `/api/services/${service.id}`,
        undefined,
        planner.token,
      );
      const duplicate = await ok(
        "POST",
        `/api/services/${service.id}/duplicate`,
        {
          revision: service.revision,
          title: "Duplicate",
          serviceDate: "2099-06-02",
        },
        planner.token,
      );
      const copied = await ok(
        "GET",
        `/api/services/${duplicate.id}/staffing`,
        undefined,
        planner.token,
      );
      assert.equal(copied.slots.length, 1);
      assert.equal(copied.slots[0].userId, null);
      assert.equal(copied.slots[0].status, "Unconfirmed");
      assert.equal("itemId" in copied.slots[0], false);
      // A second template instance remains independent of changes to the first.
      const second = await ok(
        "POST",
        "/api/services",
        {
          title: "Following worship",
          serviceDate: "2099-06-08",
          serviceTypeId: type.id,
          templateId: template.id,
        },
        planner.token,
      );
      assert.equal(
        (
          await ok(
            "GET",
            `/api/services/${second.id}/staffing`,
            undefined,
            planner.token,
          )
        ).slots[0].userId,
        null,
      );
      state = await ok(
        "DELETE",
        `/api/services/${service.id}/staffing/slots/${slotId}`,
        { revision: state.revision },
        planner.token,
      );
      assert.equal(state.slots.length, 0);
      assert.equal(await status(), "empty");
      assert.deepEqual(
        await ok("GET", "/api/auth/assignments", undefined, alternate.token),
        [],
      );
      // Item removal does not change service-level requirements.
      const deleted = await ok(
        "DELETE",
        `/api/services/${duplicate.id}/items/${duplicate.items[0].id}`,
        { revision: duplicate.revision },
        planner.token,
      );
      assert.equal(
        (
          await ok(
            "GET",
            `/api/services/${deleted.id}/staffing`,
            undefined,
            planner.token,
          )
        ).slots.length,
        1,
      );
      // Past and archived services stay off the dashboard and reject responses.
      let past = await ok(
        "POST",
        "/api/services",
        { title: "Past", serviceDate: "2000-01-01" },
        planner.token,
      );
      let pastStaffing = await ok(
        "PUT",
        `/api/services/${past.id}/staffing/groups`,
        { revision: past.revision, groupIds: [group.id] },
        planner.token,
      );
      pastStaffing = await ok(
        "POST",
        `/api/services/${past.id}/staffing/slots`,
        { revision: pastStaffing.revision, groupId: group.id, roleId: role.id },
        planner.token,
      );
      pastStaffing = await ok(
        "PUT",
        `/api/services/${past.id}/staffing/slots/${pastStaffing.slots[0].id}`,
        { revision: pastStaffing.revision, userId: singer.id },
        planner.token,
      );
      assert.deepEqual(
        await ok("GET", "/api/auth/assignments", undefined, singer.token),
        [],
      );
      assert.equal(
        (
          await call(
            "PUT",
            `/api/auth/assignments/${pastStaffing.slots[0].id}`,
            { revision: pastStaffing.slots[0].revision, status: "Confirmed" },
            singer.token,
          )
        ).statusCode,
        409,
      );
      state = await ok(
        "GET",
        `/api/services/${second.id}/staffing`,
        undefined,
        planner.token,
      );
      state = await ok(
        "PUT",
        `/api/services/${second.id}/staffing/slots/${state.slots[0].id}`,
        { revision: state.revision, userId: singer.id },
        planner.token,
      );
      await ok(
        "POST",
        `/api/services/${second.id}/archive`,
        { revision: state.revision, archived: true },
        planner.token,
      );
      assert.deepEqual(
        await ok("GET", "/api/auth/assignments", undefined, singer.token),
        [],
      );
      assert.equal(
        (
          await call(
            "PUT",
            `/api/auth/assignments/${state.slots[0].id}`,
            { revision: state.slots[0].revision, status: "Confirmed" },
            singer.token,
          )
        ).statusCode,
        409,
      );
      // Multiple copies of one role accept different people, and template defaults
      // produce new invitations without appearing on the template assignee's dashboard.
      staffing = await ok(
        "GET",
        `/api/services/${template.id}/staffing`,
        undefined,
        planner.token,
      );
      staffing = await ok(
        "PUT",
        `/api/services/${template.id}/staffing/slots/${staffing.slots[0].id}`,
        { revision: staffing.revision, userId: singer.id },
        planner.token,
      );
      staffing = await ok(
        "POST",
        `/api/services/${template.id}/staffing/slots`,
        { revision: staffing.revision, groupId: group.id, roleId: role.id },
        planner.token,
      );
      assert.equal(staffing.slots.length, 2);
      const extraSlot = staffing.slots.find(
        (slot: any) => slot.userId === null,
      );
      assert.equal(
        (
          await call(
            "PUT",
            `/api/services/${template.id}/staffing/slots/${extraSlot.id}`,
            { revision: staffing.revision, userId: singer.id },
            planner.token,
          )
        ).statusCode,
        409,
      );
      staffing = await ok(
        "PUT",
        `/api/services/${template.id}/staffing/slots/${extraSlot.id}`,
        { revision: staffing.revision, userId: alternate.id },
        planner.token,
      );
      assert.deepEqual(
        await ok("GET", "/api/auth/assignments", undefined, singer.token),
        [],
      );
      assert.deepEqual(
        await ok("GET", "/api/auth/assignments", undefined, alternate.token),
        [],
      );
      const singerDefault = staffing.slots.find(
        (slot: any) => slot.userId === singer.id,
      );
      assert.equal(
        (
          await call(
            "PUT",
            `/api/auth/assignments/${singerDefault.id}`,
            { revision: singerDefault.revision, status: "Confirmed" },
            singer.token,
          )
        ).statusCode,
        409,
      );
      const fromDefaults = await ok(
        "POST",
        "/api/services",
        {
          title: "From defaults",
          serviceDate: "2099-07-01",
          serviceTypeId: type.id,
          templateId: template.id,
        },
        planner.token,
      );
      const invitations = await ok(
        "GET",
        `/api/services/${fromDefaults.id}/staffing`,
        undefined,
        planner.token,
      );
      assert.equal(invitations.slots.length, 2);
      assert.deepEqual(
        invitations.slots.map((slot: any) => slot.userId).sort(),
        [singer.id, alternate.id].sort(),
      );
      assert.ok(
        invitations.slots.every((slot: any) => slot.status === "Unconfirmed"),
      );
      assert.equal(fromDefaults.staffingStatus, "unconfirmed");
      assert.equal(
        (await ok("GET", "/api/auth/assignments", undefined, singer.token))[0]
          .serviceId,
        fromDefaults.id,
      );
      assert.equal(
        (
          await ok("GET", "/api/auth/assignments", undefined, alternate.token)
        )[0].serviceId,
        fromDefaults.id,
      );
    } finally {
      await app?.close();
      await c?.close();
      if (created)
        await root.db.execute(
          sql`drop database ${sql.identifier(database)} with (force)`,
        );
      await root.close();
      await rm(directory, { recursive: true, force: true });
    }
  },
);
