import {
  calendarDateInZone,
  effectiveTimeZone,
  endOfServiceInZone,
  nextMidnightInZone,
} from "../src/modules/server-location.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { connect, services } from "@church/database";
import {
  archiveCutoff,
  defaultServiceArchiving,
  defaultTemplateSchedule,
  scheduledDates,
  serverCalendarDate,
  type ServiceDetail,
} from "@church/planning-model";
import { buildApp } from "../src/app.js";
import { generateScheduledServices } from "../src/modules/planning.js";
import { archiveOldServices } from "../src/modules/service-archiving.js";

test("recurrence uses calendar dates, skips missing dates, and anchors weekly intervals", () => {
  const today = "2026-12-14";
  const schedule = { ...defaultTemplateSchedule(today), weeksAhead: 7 };
  assert.deepEqual(
    scheduledDates(
      {
        ...schedule,
        repeat: { kind: "weekly", every: 2, weekday: 0 },
      },
      today,
    ),
    ["2026-12-20", "2027-01-03", "2027-01-17", "2027-01-31"],
  );
  assert.deepEqual(
    scheduledDates(
      {
        ...schedule,
        weeksAhead: 20,
        repeat: { kind: "month-day", day: 31 },
      },
      today,
    ),
    ["2026-12-31", "2027-01-31", "2027-03-31"],
  );
  assert.deepEqual(
    scheduledDates(
      {
        ...schedule,
        repeat: { kind: "month-weekday", ordinal: -1, weekday: 0 },
      },
      today,
    ),
    ["2026-12-27", "2027-01-31"],
  );
  assert.deepEqual(
    scheduledDates(
      {
        ...schedule,
        repeat: { kind: "month-weekday", ordinal: 5, weekday: 0 },
      },
      today,
    ),
    ["2027-01-31"],
  );
  assert.equal(
    archiveCutoff("2028-03-31", defaultServiceArchiving),
    "2028-02-29",
  );
});

test("server calendar and service deadlines honor daylight saving transitions and fixed offsets", () => {
  const zone = "America/New_York";
  const fixed = effectiveTimeZone({ timeZone: zone, fixedUtcOffset: -300 });
  const summer = new Date("2026-07-01T04:30:00Z");
  assert.equal(calendarDateInZone(summer, zone), "2026-07-01");
  assert.equal(calendarDateInZone(summer, fixed), "2026-06-30");
  assert.equal(
    nextMidnightInZone(new Date("2026-03-08T05:00:00Z"), zone),
    Date.parse("2026-03-09T04:00:00Z"),
  );
  assert.equal(
    nextMidnightInZone(new Date("2026-11-01T04:00:00Z"), zone),
    Date.parse("2026-11-02T05:00:00Z"),
  );
  assert.equal(
    endOfServiceInZone("2026-03-08", "01:30", 90, zone),
    Date.parse("2026-03-08T08:00:00Z"),
  );
  assert.equal(
    endOfServiceInZone("2026-03-08", null, 0, fixed),
    Date.parse("2026-03-09T05:00:00Z"),
  );
});

test(
  "template occurrences and archiving are persistent, concurrency-safe, and authorized",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    const root = connect(process.env.TEST_DATABASE_URL!);
    const name = "automation_test_" + randomUUID().replaceAll("-", "");
    const dir = await mkdtemp(join(tmpdir(), "church-automation-"));
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.pathname = "/" + name;
    const c = connect(url.href);
    let app: Awaited<ReturnType<typeof buildApp>> | undefined;
    try {
      await root.db.execute(sql`CREATE DATABASE ${sql.identifier(name)}`);
      await migrate(c.db, {
        migrationsFolder: fileURLToPath(
          new URL("../../../packages/database/drizzle", import.meta.url),
        ),
      });
      app = await buildApp(c.db, dir);
      let token: string | undefined;
      const call = (
        method: "GET" | "POST" | "PUT",
        url: string,
        payload?: object,
        auth = token,
      ) =>
        app!.inject({
          method,
          url,
          payload,
          headers: auth ? { authorization: `Bearer ${auth}` } : {},
        });
      async function ok<T = any>(
        method: "GET" | "POST" | "PUT",
        url: string,
        payload?: object,
      ) {
        const response = await call(method, url, payload);
        assert.ok(response.statusCode < 400, response.body);
        return response.json<T>();
      }
      token = (
        await ok("POST", "/api/auth/register", {
          name: "admin",
          password: "temporary-test-password",
        })
      ).token;
      await ok("POST", "/api/people/users", {
        name: "planner",
        userType: "User",
        enabled: true,
        appAccess: ["plans"],
        password: "temporary-planner-password",
      });
      const planner = (
        await ok("POST", "/api/auth/login", {
          name: "planner",
          password: "temporary-planner-password",
        })
      ).token;

      const serviceType = await ok("POST", "/api/service-types", {
        name: "Worship",
      });
      let template = await ok<ServiceDetail>("POST", "/api/services", {
        title: "Regular worship",
        serviceTypeId: serviceType.id,
        serviceDate: null,
        isTemplate: true,
        startTime: "10:00",
      });
      template = await ok<ServiceDetail>(
        "POST",
        `/api/services/${template.id}/items`,
        {
          revision: template.revision,
          item: { kind: "song", title: "Opening", placeholder: true },
        },
      );
      const schedulePath = `/api/services/${template.id}/schedule`;
      const today = serverCalendarDate();
      const initial = await ok("GET", schedulePath);
      assert.equal(initial.today, today);
      assert.equal(initial.schedule.enabled, false);
      const createdManually = await ok<ServiceDetail>("POST", "/api/services", {
        title: "Custom title",
        serviceDate: today,
        serviceTypeId: serviceType.id,
        templateId: template.id,
      });
      const rule = {
        ...defaultTemplateSchedule(today),
        enabled: true,
        weeksAhead: 1,
      };
      const response = await call("PUT", schedulePath, rule, planner);
      assert.equal(response.statusCode, 200, response.body);
      const january = new Date(today + "T12:00:00");
      january.setDate(january.getDate() + 7);
      const upcoming = serverCalendarDate(january);
      assert.deepEqual(response.json().createdDates.sort(), [today, upcoming]);
      const list = () =>
        c.db
          .select()
          .from(services)
          .where(eq(services.sourceTemplateId, template.id));
      let copies = await list();
      assert.equal(copies.length, 2);
      assert.equal(
        copies.find((row) => row.id === createdManually.id)?.title,
        "Custom title",
      );
      const generated = copies.find((row) => row.serviceDate === upcoming)!;
      const generatedDetail = await ok<ServiceDetail>(
        "GET",
        `/api/services/${generated.id}`,
      );
      assert.equal(generatedDetail.startTime, "10:00");
      assert.equal(generatedDetail.items[0].title, "Opening");
      assert.notEqual(generatedDetail.items[0].id, template.items[0].id);

      await ok("POST", `/api/services/${generated.id}/archive`, {
        revision: generated.revision,
        archived: true,
      });
      const runs = await Promise.all([
        generateScheduledServices(c.db, january),
        generateScheduledServices(c.db, january),
      ]);
      assert.equal(runs[0] + runs[1], 1);
      copies = await list();
      assert.equal(copies.length, 3);
      assert.equal(
        copies.filter((row) => row.serviceDate === upcoming).length,
        1,
      );
      assert.ok(copies.find((row) => row.id === generated.id)?.archivedAt);
      await ok("PUT", schedulePath, { ...rule, enabled: false });
      january.setDate(january.getDate() + 14);
      assert.equal(await generateScheduledServices(c.db, january), 0);

      const locationPath = "/api/settings/location";
      assert.equal(
        (await call("GET", locationPath, undefined, planner)).statusCode,
        403,
      );
      assert.equal(
        (
          await call(
            "PUT",
            locationPath,
            { timeZone: "UTC", fixedUtcOffset: null },
            planner,
          )
        ).statusCode,
        403,
      );
      assert.equal(
        (
          await call("PUT", locationPath, {
            timeZone: "Invalid/Zone",
            fixedUtcOffset: null,
          })
        ).statusCode,
        400,
      );
      assert.equal(
        (
          await call("PUT", locationPath, {
            timeZone: "UTC",
            fixedUtcOffset: 900,
          })
        ).statusCode,
        400,
      );
      const fixedLocation = {
        timeZone: "America/New_York",
        fixedUtcOffset: -300,
      };
      assert.deepEqual(
        await ok("PUT", locationPath, fixedLocation),
        fixedLocation,
      );
      assert.deepEqual(await ok("GET", locationPath), fixedLocation);
      assert.equal(
        (await ok("GET", schedulePath)).today,
        calendarDateInZone(new Date(), "-05:00"),
      );
      await ok("PUT", locationPath, { timeZone: "UTC", fixedUtcOffset: 840 });
      assert.equal(
        (await ok("GET", schedulePath)).today,
        calendarDateInZone(new Date(), "+14:00"),
      );

      const settings = "/api/settings/service-archiving";
      assert.deepEqual(await ok("GET", settings), defaultServiceArchiving);
      for (const [method, path, payload] of [
        ["GET", settings, undefined],
        ["PUT", settings, defaultServiceArchiving],
        ["POST", settings + "/apply", undefined],
      ] as const) {
        assert.equal(
          (await call(method, path, payload, planner)).statusCode,
          403,
        );
      }
      const old = await ok<ServiceDetail>("POST", "/api/services", {
        title: "Past worship",
        serviceDate: "2000-01-01",
      });
      await ok("PUT", settings, {
        ...defaultServiceArchiving,
        autoArchiveServices: false,
      });
      assert.equal(await archiveOldServices(c.db), 0);
      assert.deepEqual(await ok("POST", settings + "/apply"), { archived: 1 });
      const archived = await ok<ServiceDetail>(
        "GET",
        `/api/services/${old.id}`,
      );
      assert.ok(archived.archivedAt);
      assert.equal(archived.revision, old.revision + 1);
      assert.deepEqual(await ok("POST", settings + "/apply"), { archived: 0 });
      await ok("POST", `/api/services/${old.id}/archive`, {
        revision: archived.revision,
        archived: false,
      });
      await ok("PUT", settings, defaultServiceArchiving);
      assert.equal(await archiveOldServices(c.db), 0);
      const another = await ok<ServiceDetail>("POST", "/api/services", {
        title: "Another past service",
        serviceDate: "2000-01-02",
      });
      assert.equal(await archiveOldServices(c.db), 1);
      assert.ok(
        (await ok<ServiceDetail>("GET", `/api/services/${another.id}`))
          .archivedAt,
      );
      assert.equal(
        (await ok<ServiceDetail>("GET", `/api/services/${template.id}`))
          .archivedAt,
        null,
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
