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
import { defaultStyle, themeAppearance } from "@church/slides-model";
import { buildApp } from "../src/app.js";
test(
  "service types own templates, copy independent slides, assign placeholders and isolate song themes",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.NODE_ENV = "test";
    const root = connect(process.env.TEST_DATABASE_URL!),
      database = "types_test_" + randomUUID().replaceAll("-", ""),
      dir = await mkdtemp(join(tmpdir(), "service-types-"));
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
      let token = "";
      const raw = (method: any, url: string, payload?: unknown) =>
        app!.inject({
          method,
          url,
          payload: payload as any,
          headers: token ? { authorization: `Bearer ${token}` } : {},
        });
      const call = async (method: any, url: string, payload?: unknown) => {
        const r = await raw(method, url, payload);
        assert.ok(r.statusCode < 400, r.body);
        return r.json();
      };
      token = (
        await call("POST", "/api/auth/register", {
          name: "admin",
          password: "temporary-test-password",
        })
      ).token;
      const a = await call("POST", "/api/slides/themes", {
          name: "Youth",
          style: themeAppearance({ ...defaultStyle, background: "#112233" }),
        }),
        b = await call("POST", "/api/slides/themes", {
          name: "Sunday",
          style: themeAppearance({ ...defaultStyle, background: "#445566" }),
        });
      const youth = await call("POST", "/api/service-types", {
          name: "Youth Service",
          defaultThemeId: a.id,
        }),
        sunday = await call("POST", "/api/service-types", {
          name: "Sunday Morning",
          defaultThemeId: b.id,
        });
      const admin = token;
      await call("POST", "/api/people/users", {
        name: "planner",
        password: "planner-test-password",
        userType: "User",
        enabled: true,
        appAccess: ["plans"],
      });
      const beforeNewTheme = await call("GET", "/api/slides/themes");
      token = (
        await call("POST", "/api/auth/login", {
          name: "planner",
          password: "planner-test-password",
        })
      ).token;
      assert.equal((await raw("GET", "/api/slides/themes")).statusCode, 403);
      const typeWithTheme = await call("POST", "/api/service-types", {
        name: "  Evening Worship  ",
        createTheme: true,
      });
      assert.equal(typeWithTheme.name, "Evening Worship");
      assert.equal(
        (
          await raw("POST", "/api/service-types", {
            name: "Youth",
            createTheme: true,
          })
        ).statusCode,
        409,
      );
      assert.equal(
        (
          await raw("POST", "/api/service-types", {
            name: "Youth Service",
            createTheme: true,
          })
        ).statusCode,
        409,
      );
      token = admin;
      const afterNewTheme = await call("GET", "/api/slides/themes");
      const newTheme = afterNewTheme.themes.find(
        ({ id }: { id: string }) => id === typeWithTheme.defaultThemeId,
      );
      const defaultTheme = beforeNewTheme.themes.find(
        ({ id }: { id: string }) => id === beforeNewTheme.defaultThemeId,
      );
      assert.equal(newTheme.name, typeWithTheme.name);
      assert.equal(newTheme.updatedBy, "planner");
      assert.deepEqual(newTheme.style, defaultTheme.style);
      assert.equal(afterNewTheme.revision, beforeNewTheme.revision + 1);
      assert.equal(
        afterNewTheme.themes.length,
        beforeNewTheme.themes.length + 1,
      );
      assert.equal(
        (
          await raw("PUT", `/api/service-types/${youth.id}`, {
            name: youth.name,
            defaultThemeId: a.id,
            revision: 99,
          })
        ).statusCode,
        409,
      );
      assert.equal(
        (
          await raw("POST", "/api/services", {
            title: "Bad template",
            isTemplate: true,
            serviceDate: "2026-11-22",
            serviceTypeId: youth.id,
          })
        ).statusCode,
        400,
      );
      let template = await call("POST", "/api/services", {
        title: "Regular Youth",
        isTemplate: true,
        serviceDate: null,
        serviceTypeId: youth.id,
        startTime: "18:30",
        location: "Youth room",
        notes: "Template notes",
      });
      assert.equal(template.serviceDate, null);
      template = await call("POST", `/api/services/${template.id}/items`, {
        revision: template.revision,
        item: { kind: "song", title: "Opening song", placeholder: true },
      });
      template = await call("POST", `/api/services/${template.id}/items`, {
        revision: template.revision,
        item: { kind: "prayer", title: "Welcome" },
      });
      assert.equal(
        (await call("GET", "/api/services")).some(
          (s: any) => s.id === template.id,
        ),
        false,
      );
      assert.equal(
        (await call("GET", "/api/services?templates=only")).some(
          (s: any) => s.id === template.id,
        ),
        true,
      );
      const templateRoom = await call(
        "GET",
        `/api/slides/services/${template.id}`,
      );
      assert.equal(templateRoom.service.isTemplate, true);
      assert.ok(templateRoom.items[0].slides.length);
      const placeholder = templateRoom.items[0],
        welcome = templateRoom.items[1],
        slideId = randomUUID();
      await call(
        "PUT",
        `/api/slides/services/${template.id}/items/${placeholder.id}`,
        {
          revision: 0,
          sourceHash: placeholder.sourceHash,
          data: {
            style: { ...defaultStyle, fontSize: 64 },
            theme: {
              themeId: a.id,
              useServiceTypeDefault: true,
              overrides: { fontSize: 64 },
            },
          },
        },
      );
      await call(
        "PUT",
        `/api/slides/services/${template.id}/items/${welcome.id}`,
        {
          revision: 0,
          sourceHash: welcome.sourceHash,
          data: {
            style: defaultStyle,
            theme: {
              themeId: a.id,
              useServiceTypeDefault: true,
              overrides: {},
            },
            slides: [{ id: slideId, text: "Welcome everyone" }],
          },
        },
      );
      assert.equal(
        (
          await raw("PUT", `/api/slides/services/${template.id}/live`, {
            revision: 0,
            blank: true,
          })
        ).statusCode,
        400,
      );
      assert.equal(
        (
          await raw("POST", "/api/services", {
            title: "Wrong type",
            serviceDate: "2026-11-22",
            serviceTypeId: sunday.id,
            templateId: template.id,
          })
        ).statusCode,
        400,
      );
      const copy = await call(
        "POST",
        `/api/services/${template.id}/duplicate`,
        {
          title: "Copy of Regular Youth",
          serviceDate: null,
          revision: template.revision,
        },
      );
      assert.notEqual(copy.id, template.id);
      assert.equal(copy.title, "Copy of Regular Youth");
      assert.equal(copy.isTemplate, true);
      assert.equal(copy.serviceDate, null);
      assert.equal(copy.serviceTypeId, youth.id);
      assert.equal(copy.startTime, template.startTime);
      assert.equal(copy.location, template.location);
      assert.equal(copy.notes, template.notes);
      assert.deepEqual(
        copy.items.map((item: { title: string }) => item.title),
        ["Opening song", "Welcome"],
      );
      assert.equal(copy.items[0].placeholder, true);
      assert.notEqual(copy.items[1].id, welcome.id);
      const copyRoom = await call("GET", `/api/slides/services/${copy.id}`);
      assert.equal(copyRoom.items[0].style.fontSize, 64);
      assert.equal(copyRoom.items[1].slides[0].text, "Welcome everyone");

      let service = await call("POST", "/api/services", {
        title: "Youth this week",
        serviceDate: "2026-11-22",
        serviceTypeId: youth.id,
        templateId: template.id,
      });
      assert.equal(service.startTime, "18:30");
      assert.equal(service.location, "Youth room");
      assert.equal(service.items.length, 2);
      assert.notEqual(service.items[0].id, placeholder.id);
      assert.equal(service.items[0].arrangementId, null);
      let room = await call("GET", `/api/slides/services/${service.id}`);
      assert.equal(room.items[1].slides[0].text, "Welcome everyone");
      assert.equal(room.items[0].style.fontSize, 64);
      await call(
        "PUT",
        `/api/slides/services/${template.id}/items/${welcome.id}`,
        {
          revision: 1,
          sourceHash: welcome.sourceHash,
          data: {
            style: defaultStyle,
            slides: [{ id: slideId, text: "Changed template" }],
          },
        },
      );
      assert.equal(
        (await call("GET", `/api/slides/services/${service.id}`)).items[1]
          .slides[0].text,
        "Welcome everyone",
      );
      const song = await call("POST", "/api/songs", { title: "One song" }),
        arr = await call("POST", `/api/songs/${song.id}/arrangements`, {
          name: "Original",
          musicalKey: "C",
          chart: "[C]Line one\nLine two",
        });
      assert.equal(
        (
          await raw("POST", `/api/services/${template.id}/items`, {
            revision: template.revision,
            item: { kind: "song", arrangementId: arr.id },
          })
        ).statusCode,
        400,
      );
      service = await call(
        "PUT",
        `/api/services/${service.id}/items/${service.items[0].id}`,
        {
          revision: service.revision,
          item: { kind: "song", arrangementId: arr.id },
        },
      );
      room = await call("GET", `/api/slides/services/${service.id}`);
      assert.equal(room.items[0].style.fontSize, 64);
      assert.equal(room.items[0].style.background, "#112233");
      assert.equal(room.items[0].slides[0].text, "Line one\nLine two");
      let other = await call("POST", "/api/services", {
        title: "Sunday",
        serviceDate: "2026-11-22",
        serviceTypeId: sunday.id,
      });
      other = await call("POST", `/api/services/${other.id}/items`, {
        revision: other.revision,
        item: { kind: "song", arrangementId: arr.id },
      });
      const otherRoom = await call("GET", `/api/slides/services/${other.id}`);
      assert.equal(otherRoom.items[0].style.background, "#445566");
      assert.notEqual(room.items[0].record.key, otherRoom.items[0].record.key);
      let repeat = await call("POST", "/api/services", {
        title: "Youth next week",
        serviceDate: "2026-11-29",
        serviceTypeId: youth.id,
      });
      repeat = await call("POST", `/api/services/${repeat.id}/items`, {
        revision: repeat.revision,
        item: { kind: "song", arrangementId: arr.id },
      });
      assert.equal(
        (await call("GET", `/api/slides/services/${repeat.id}`)).items[0].style
          .fontSize,
        64,
      );
      const changeType = (plan: typeof service, serviceTypeId: string | null) =>
        call("PUT", `/api/services/${plan.id}`, {
          title: plan.title,
          serviceDate: plan.serviceDate,
          startTime: plan.startTime,
          location: plan.location,
          notes: plan.notes,
          revision: plan.revision,
          isTemplate: plan.isTemplate,
          serviceTypeId,
        });
      template = await changeType(template, sunday.id);
      assert.equal(template.serviceTypeId, sunday.id);
      assert.equal(
        (await call("GET", `/api/services/${service.id}`)).serviceTypeId,
        youth.id,
      );
      const originalItems = service.items;
      service = await changeType(service, sunday.id);
      assert.deepEqual(service.items, originalItems);
      const switched = await call("GET", `/api/slides/services/${service.id}`);
      assert.equal(switched.items[0].style.background, "#445566");
      assert.equal(switched.items[1].slides[0].text, "Welcome everyone");
      service = await changeType(service, null);
      assert.equal(service.serviceTypeId, null);
      service = await changeType(service, youth.id);
      assert.equal(
        (await call("GET", `/api/slides/services/${service.id}`)).items[0].style
          .fontSize,
        64,
      );
      const liveItem = room.items[0];
      await call("PUT", `/api/slides/services/${service.id}/live`, {
        revision: 0,
        itemId: liveItem.id,
        slideId: liveItem.slides[0].id,
        itemRevision: liveItem.record.revision,
        sourceHash: liveItem.sourceHash,
      });
      await call("PUT", `/api/service-types/${youth.id}`, {
        name: youth.name,
        defaultThemeId: b.id,
        revision: youth.revision,
      });
      room = await call("GET", `/api/slides/services/${service.id}`);
      assert.equal(room.items[0].style.background, "#445566");
      assert.equal(room.items[0].style.fontSize, 64);
      assert.equal(
        (await call("GET", `/api/slides/output/${service.id}`)).output.style
          .background,
        "#112233",
      );
      assert.equal(
        (await call("GET", `/api/songs/${song.id}`)).arrangements.find(
          (a: any) => a.id === arr.id,
        ).chart,
        arr.chart,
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
