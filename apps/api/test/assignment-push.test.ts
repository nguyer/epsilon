import { test } from "node:test";
import assert from "node:assert/strict";
import { createECDH, createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import webPush from "web-push";
import {
  assignmentPushJobs,
  pushSubscriptions,
  connect,
  groupMembers,
  groupRoles,
  peopleGroups,
  serviceAssignments,
  serviceGroups,
  slideOperators,
  slideSessions,
} from "@church/database";
import type { ServiceDetail, StaffingDetail } from "@church/planning-model";
import { buildApp } from "../src/app.js";
import { deliverAssignmentPush } from "../src/assignment-push-worker.js";

test(
  "assignment pushes wait for publication of a template, group roles, and respect responses",
  {
    skip: !process.env.TEST_DATABASE_URL,
  },
  async (t) => {
    const root = connect(process.env.TEST_DATABASE_URL!);
    const name = "assignment_push_" + randomUUID().replaceAll("-", "");
    const dir = await mkdtemp(join(tmpdir(), "church-push-"));
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.pathname = "/" + name;
    const c = connect(url.href);
    let app: Awaited<ReturnType<typeof buildApp>> | undefined;
    const config = {
      subject: "mailto:fixture@example.org",
      ...webPush.generateVAPIDKeys(),
    };
    for (const [name, value] of Object.entries({
      WEB_PUSH_SUBJECT: config.subject,
      WEB_PUSH_PUBLIC_KEY: config.publicKey,
      WEB_PUSH_PRIVATE_KEY: config.privateKey,
    })) {
      const previous = process.env[name];
      process.env[name] = value;
      t.after(() => {
        if (previous === undefined) delete process.env[name];
        else process.env[name] = previous;
      });
    }
    try {
      await root.db.execute(sql`CREATE DATABASE ${sql.identifier(name)}`);
      await migrate(c.db, {
        migrationsFolder: fileURLToPath(
          new URL("../../../packages/database/drizzle", import.meta.url),
        ),
      });
      app = await buildApp(c.db, dir);
      const bootstrap = await app.inject({
        method: "POST",
        url: "/api/auth/register",
        payload: { name: "admin", password: "temporary-test-password" },
      });
      assert.equal(bootstrap.statusCode, 200, bootstrap.body);
      const admin = {
        id: "",
        authorization: "Bearer " + bootstrap.json().token,
      };

      async function account(
        name: string,
        appAccess: string[],
        language: "en" | "es",
      ) {
        const token = randomUUID();
        const [user] = await c.db
          .insert(slideOperators)
          .values({ name, appAccess, language, passwordHash: "fixture" })
          .returning();
        await c.db.insert(slideSessions).values({
          operatorId: user.id,
          tokenHash: createHash("sha256").update(token).digest("hex"),
          expiresAt: new Date(Date.now() + 600_000),
        });
        return { id: user.id, authorization: "Bearer " + token };
      }
      const planner = await account("planner", ["plans"], "en");
      const volunteer = await account("volunteer", [], "es");
      const second = await account("second", [], "en");
      const call = (
        method: "GET" | "POST" | "PUT" | "DELETE",
        url: string,
        payload?: object,
        user = planner,
      ) =>
        app!.inject({
          method,
          url,
          payload,
          headers: { authorization: user.authorization },
        });
      async function ok<T>(
        method: "GET" | "POST" | "PUT" | "DELETE",
        url: string,
        payload?: object,
        user = planner,
      ) {
        const response = await call(method, url, payload, user);
        assert.ok(response.statusCode < 400, response.body);
        return response.json<T>();
      }
      const secondDevice = "https://fcm.googleapis.com/fcm/send/second";
      const volunteerDevice = "https://fcm.googleapis.com/fcm/send/volunteer";
      function device(endpoint: string) {
        const key = createECDH("prime256v1");
        key.generateKeys();
        return {
          endpoint,
          keys: {
            p256dh: key.getPublicKey().toString("base64url"),
            auth: randomBytes(16).toString("base64url"),
          },
        };
      }
      const subscription = device(volunteerDevice);
      assert.equal(
        (
          await call(
            "PUT",
            "/api/auth/push",
            {
              ...subscription,
              endpoint: "https://127.0.0.1/private",
            },
            volunteer,
          )
        ).statusCode,
        400,
      );
      await ok("PUT", "/api/auth/push", subscription, volunteer);
      await ok("PUT", "/api/auth/push", device(secondDevice), second);
      assert.deepEqual(
        await ok(
          "POST",
          "/api/auth/push/status",
          { endpoint: volunteerDevice },
          second,
        ),
        { enabled: false },
      );

      const [group] = await c.db
        .insert(peopleGroups)
        .values({ name: "Band" })
        .returning();
      const roles = await c.db
        .insert(groupRoles)
        .values([
          { groupId: group.id, name: "Piano" },
          { groupId: group.id, name: "Voice" },
          { groupId: group.id, name: "Guitar" },
        ])
        .returning();
      await c.db.insert(groupMembers).values(
        [volunteer, second].map(({ id }) => ({
          userId: id,
          groupId: group.id,
          roleIds: roles.map((role) => role.id),
        })),
      );
      const type = await ok<{ id: string }>(
        "POST",
        "/api/service-types",
        { name: "Sunday" },
        admin,
      );
      const template = await ok<ServiceDetail>("POST", "/api/services", {
        title: "Sunday template",
        isTemplate: true,
        serviceTypeId: type.id,
        serviceDate: null,
      });
      const [templateGroup] = await c.db
        .insert(serviceGroups)
        .values({ serviceId: template.id, groupId: group.id })
        .returning();
      const rows = await c.db
        .insert(serviceAssignments)
        .values(
          roles.map((role) => ({
            serviceGroupId: templateGroup.id,
            roleId: role.id,
          })),
        )
        .returning();
      let staffing = await ok<StaffingDetail>(
        "GET",
        `/api/services/${template.id}/staffing`,
      );
      for (const [index, slot] of rows.entries()) {
        staffing = await ok<StaffingDetail>(
          "PUT",
          `/api/services/${template.id}/staffing/slots/${slot.id}`,
          {
            revision: staffing.revision,
            userId: index < 2 ? volunteer.id : second.id,
          },
        );
      }
      assert.equal((await c.db.select().from(assignmentPushJobs)).length, 0);
      const future = new Date(Date.now() + 14 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const service = await ok<ServiceDetail>("POST", "/api/services", {
        title: "Sunday worship",
        templateId: template.id,
        serviceTypeId: type.id,
        serviceDate: future,
      });
      const path = `/api/services/${service.id}/staffing`;
      staffing = await ok<StaffingDetail>("GET", path);
      assert.deepEqual(staffing.notifications, {
        invitations: 2,
        reminders: 0,
        unavailable: 0,
      });
      assert.equal((await c.db.select().from(assignmentPushJobs)).length, 0);
      assert.equal(
        (
          await call(
            "POST",
            path + "/invitations",
            { revision: staffing.revision },
            volunteer,
          )
        ).statusCode,
        403,
      );
      const publish = await ok<{ staffing: StaffingDetail; queued: number }>(
        "POST",
        path + "/invitations",
        { revision: staffing.revision },
      );
      assert.equal(publish.queued, 2);
      assert.equal(
        (
          await call("POST", path + "/invitations", {
            revision: staffing.revision,
          })
        ).statusCode,
        409,
      );
      const delivered: {
        endpoint: string;
        title: string;
        body: string;
        assignmentId: string;
      }[] = [];
      const send: typeof webPush.sendNotification = async (target, payload) => {
        delivered.push({
          endpoint: target.endpoint,
          ...JSON.parse(payload as string),
        });
        return { statusCode: 201, body: "", headers: {} };
      };
      const counts = await Promise.all([
        deliverAssignmentPush(c.db, config, send),
        deliverAssignmentPush(c.db, config, send),
      ]);
      assert.equal(counts[0] + counts[1], 2);
      const first = delivered.find(
        (message) => message.endpoint === volunteerDevice,
      )!;
      assert.equal(first.title, "Nueva asignación de servicio");
      assert.match(first.body, /Piano/);
      assert.match(first.body, /Voice/);
      const other = publish.staffing.slots.find(
        (slot) => slot.userId === second.id,
      )!;
      await ok(
        "PUT",
        `/api/auth/assignments/${other.id}`,
        { revision: other.revision, status: "Declined" },
        second,
      );
      staffing = await ok<StaffingDetail>("GET", path);
      assert.deepEqual(staffing.notifications, {
        invitations: 0,
        reminders: 1,
        unavailable: 0,
      });
      const resend = await ok<{ queued: number }>(
        "POST",
        path + "/invitations",
        { revision: staffing.revision },
      );
      assert.equal(resend.queued, 1);
      await deliverAssignmentPush(c.db, config, send);
      assert.equal(delivered.at(-1)?.title, "Recordatorio de asignación");
      for (const slot of staffing.slots.filter(
        (slot) => slot.userId === volunteer.id,
      ))
        await ok(
          "PUT",
          `/api/auth/assignments/${slot.id}`,
          { revision: slot.revision, status: "Confirmed" },
          volunteer,
        );
      staffing = await ok<StaffingDetail>("GET", path);
      assert.deepEqual(staffing.notifications, {
        invitations: 0,
        reminders: 0,
        unavailable: 0,
      });

      const chosen = staffing.slots.find(
        (slot) => slot.userId === volunteer.id,
      )!;
      staffing = await ok<StaffingDetail>("PUT", path + "/slots/" + chosen.id, {
        revision: staffing.revision,
        userId: second.id,
      });
      assert.equal((await c.db.select().from(assignmentPushJobs)).length, 1);
      const flaky: typeof webPush.sendNotification = async () => {
        throw Object.assign(new Error("provider unavailable"), {
          statusCode: 503,
        });
      };
      await deliverAssignmentPush(c.db, config, flaky);
      const [retry] = await c.db.select().from(assignmentPushJobs);
      assert.equal(retry.attempts, 1);
      assert.ok(retry.runAfter > new Date());
      await c.db
        .update(assignmentPushJobs)
        .set({ runAfter: new Date(0) })
        .where(eq(assignmentPushJobs.id, retry.id));
      await deliverAssignmentPush(c.db, config, send);
      assert.equal(delivered.at(-1)?.title, "New service assignment");
      assert.equal(delivered.at(-1)?.endpoint, secondDevice);
      await ok("POST", "/api/auth/logout", undefined, second);
      const remaining = await c.db
        .select({ endpoint: pushSubscriptions.endpoint })
        .from(pushSubscriptions);
      assert.deepEqual(
        remaining.map(({ endpoint }) => endpoint),
        [volunteerDevice],
      );
    } finally {
      await app?.close();
      await c.close();
      await root.db.execute(
        sql`DROP DATABASE IF EXISTS ${sql.identifier(name)}`,
      );
      await root.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
