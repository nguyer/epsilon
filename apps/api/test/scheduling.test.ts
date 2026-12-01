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
import { staffingStatus } from "@church/planning-model";
import { buildApp } from "../src/app.js";
import { serviceHasEnded, serviceEndTime } from "../src/modules/scheduling.js";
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
      await ok(
        "PUT",
        "/api/settings/service-visibility",
        { allowAllServices: true },
        admin.token,
      );
      await ok(
        "PUT",
        "/api/auth/service-visibility",
        { showAllServices: true },
        planner.token,
      );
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
