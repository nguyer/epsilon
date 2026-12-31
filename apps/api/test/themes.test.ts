import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { mkdtemp, rm, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { once } from "node:events";
import WebSocket from "ws";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { connect } from "@church/database";
import {
  churchDefaultThemeId,
  defaultStyle,
  themeAppearance,
} from "@church/slides-model";
import { buildApp } from "../src/app.js";
test(
  "shared themes update linked items, protect live snapshots, reject conflicts and keep a single editable Default",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.NODE_ENV = "test";
    const admin = connect(process.env.TEST_DATABASE_URL!),
      database = "themes_test_" + randomUUID().replaceAll("-", "");
    const dir = await mkdtemp(join(tmpdir(), "theme-test-"));
    let c: ReturnType<typeof connect> | undefined,
      app: Awaited<ReturnType<typeof buildApp>> | undefined,
      socket: WebSocket | undefined,
      created = false;
    try {
      await admin.db.execute(sql`CREATE DATABASE ${sql.identifier(database)}`);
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
      async function raw(method: any, path: string, payload?: unknown) {
        return app!.inject({
          method,
          url: path,
          payload: payload as any,
          headers: token ? { authorization: `Bearer ${token}` } : {},
        });
      }
      async function call(method: any, path: string, payload?: unknown) {
        const res = await raw(method, path, payload);
        assert.ok(res.statusCode < 400, res.body);
        return res.json();
      }
      assert.equal((await raw("GET", "/api/slides/themes")).statusCode, 401);
      token = (
        await call("POST", "/api/slides/auth/register", {
          name: "themes-test",
          password: "temporary-theme-test",
        })
      ).token;
      const catalog = await call("GET", "/api/slides/themes"),
        appearance = themeAppearance({
          ...defaultStyle,
          font: "georgia",
          foreground: "#abcdef",
          linesPerSlide: 3,
          contentTransition: "fade",
          contentTransitionMs: 750,
          backgroundTransition: "cut",
        });
      const theme = await call("POST", "/api/slides/themes", {
        name: "Worship lyrics",
        style: appearance,
      });
      assert.equal(
        (
          await raw("POST", "/api/slides/themes", {
            name: "No layout",
            style: { ...appearance, breaks: [1] },
          })
        ).statusCode,
        400,
      );
      let plan = await call("POST", "/api/services", {
        title: "Theme service",
        serviceDate: "2026-11-22",
      });
      for (const title of ["Linked", "Custom", "Default"])
        plan = await call("POST", `/api/services/${plan.id}/items`, {
          revision: plan.revision,
          item: { kind: "other", title },
        });
      const path = `/api/slides/services/${plan.id}`,
        ids = plan.items.map((item: any) => item.id),
        slideIds = ids.map(() => randomUUID());
      const write = (index: number, revision: number, style: any, link?: any) =>
        call("PUT", `${path}/items/${ids[index]}`, {
          revision,
          sourceHash: "",
          data: {
            style,
            slides: [{ id: slideIds[index], text: "Mixed case words" }],
            ...(link ? { theme: link } : {}),
          },
        });
      await write(
        0,
        0,
        { ...defaultStyle, linesPerSlide: 2 },
        {
          themeId: theme.id,
          overrides: {
            foreground: "#ff0000",
            backgroundTransition: "fade-through",
            backgroundTransitionMs: 1100,
          },
        },
      );
      await write(1, 0, { ...defaultStyle, font: "verdana" });
      let room = await call("GET", path);
      assert.equal(room.items[0].style.font, "georgia");
      assert.equal(room.items[0].style.linesPerSlide, 3);
      assert.equal(room.items[0].style.contentTransition, "fade");
      assert.equal(room.items[0].style.contentTransitionMs, 750);
      assert.equal(room.items[0].style.backgroundTransition, "fade-through");
      assert.equal(room.items[0].style.backgroundTransitionMs, 1100);
      assert.equal(room.items[1].theme, undefined);
      assert.equal(room.items[2].theme.themeId, churchDefaultThemeId);
      await call("PUT", `${path}/live`, {
        revision: 0,
        itemId: ids[0],
        slideId: slideIds[0],
        itemRevision: 1,
        sourceHash: room.items[0].sourceHash,
      });
      await app.listen({ port: 0, host: "127.0.0.1" });
      const address = app.server.address() as any;
      socket = new WebSocket(
        `ws://127.0.0.1:${address.port}/api/slides/socket`,
      );
      await once(socket, "open");
      const initial = once(socket, "message");
      socket.send(
        JSON.stringify({
          type: "subscribe",
          role: "controller",
          serviceId: plan.id,
          token,
          clientId: "theme-test",
        }),
      );
      assert.ok(
        JSON.parse(String((await initial)[0])).themes.themes.some(
          (row: any) => row.id === theme.id,
        ),
      );
      const themePush = new Promise<any>((resolve, reject) => {
        const timeout = setTimeout(() => {
          socket!.off("message", listener);
          reject(new Error("No theme update was pushed"));
        }, 3000);
        const listener = (bytes: any) => {
          const event = JSON.parse(String(bytes));
          if (
            event.type === "snapshot" &&
            event.themes?.themes.some(
              (row: any) => row.id === theme.id && row.revision === 2,
            )
          ) {
            clearTimeout(timeout);
            socket!.off("message", listener);
            resolve(event);
          }
        };
        socket!.on("message", listener);
      });
      const changed = await call("PUT", `/api/slides/themes/${theme.id}`, {
        name: theme.name,
        revision: 1,
        style: { ...appearance, font: "google:Inter", shadowAngle: 90 },
      });
      assert.equal(changed.revision, 2);
      assert.equal((await themePush).room.items[0].style.font, "google:Inter");
      assert.equal(
        (
          await raw("PUT", `/api/slides/themes/${theme.id}`, {
            name: theme.name,
            revision: 1,
            style: appearance,
          })
        ).statusCode,
        409,
      );
      room = await call("GET", path);
      assert.equal(room.items[0].style.font, "google:Inter");
      assert.equal(room.items[0].style.foreground, "#ff0000");
      assert.equal(room.items[0].style.shadowAngle, 90);
      assert.ok(!("breaks" in room.items[0].style));
      assert.equal(room.items[1].style.font, "verdana");
      const output = await call("GET", `/api/slides/output/${plan.id}`);
      assert.equal(output.output.style.font, "georgia");
      assert.equal(output.output.text, "Mixed case words");
      assert.equal(
        (
          await raw("PUT", "/api/slides/theme-default", {
            themeId: theme.id,
            revision: catalog.revision,
          })
        ).statusCode,
        404,
      );
      const fixed = catalog.themes.find(
        (row: any) => row.id === churchDefaultThemeId,
      );
      await call("PUT", `/api/slides/themes/${churchDefaultThemeId}`, {
        name: "Default",
        revision: fixed.revision,
        style: { ...fixed.style, font: "times" },
      });
      assert.equal(
        (
          await raw("PUT", `/api/slides/themes/${churchDefaultThemeId}`, {
            name: "Something else",
            revision: fixed.revision + 1,
            style: fixed.style,
          })
        ).statusCode,
        400,
      );
      room = await call("GET", path);
      assert.equal(room.items[2].style.font, "times");
      assert.equal(room.items[1].style.font, "verdana");
      assert.equal(
        (await call("GET", "/api/slides/themes")).defaultThemeId,
        churchDefaultThemeId,
      );
      await write(0, 1, room.items[0].style, {
        themeId: theme.id,
        overrides: {},
      });
      room = await call("GET", path);
      assert.equal(room.items[0].style.foreground, "#abcdef");
      await call("PUT", `${path}/live`, {
        revision: 1,
        itemId: ids[0],
        slideId: slideIds[0],
        itemRevision: 2,
        sourceHash: room.items[0].sourceHash,
      });
      assert.equal(
        (await call("GET", `/api/slides/output/${plan.id}`)).output.style.font,
        "google:Inter",
      );
      const song = await call("POST", "/api/songs", { title: "Theme song" });
      const arrangement = await call(
        "POST",
        `/api/songs/${song.id}/arrangements`,
        {
          name: "Theme test",
          musicalKey: "C",
          chart: "[C]First line\n\nSecond line",
        },
      );
      let latestPlan = await call("GET", `/api/services/${plan.id}`);
      for (let i = 0; i < 2; i++)
        latestPlan = await call("POST", `/api/services/${plan.id}/items`, {
          revision: latestPlan.revision,
          item: { kind: "song", arrangementId: arrangement.id },
        });
      const songRoom = await call("GET", path),
        songItem = songRoom.items.find((row: any) => row.kind === "song");
      await call("PUT", `${path}/items/${songItem.id}`, {
        revision: 0,
        sourceHash: songItem.sourceHash,
        data: {
          style: { ...defaultStyle },
          theme: { themeId: theme.id, overrides: { allCaps: true } },
        },
      });
      const repeats = (await call("GET", path)).items.filter(
        (row: any) => row.kind === "song",
      );
      assert.equal(repeats.length, 2);
      assert.ok(
        repeats.every(
          (row: any) =>
            row.style.allCaps &&
            row.style.font === "google:Inter" &&
            row.slides.length === 2,
        ),
      );
      assert.equal(repeats[0].slides[0].text, "First line");
      assert.equal(repeats[0].record.key, repeats[1].record.key);
      await call("PUT", "/api/arrangements/" + arrangement.id, {
        name: "Theme test",
        musicalKey: "C",
        chart: "[C]Corrected line\n\nSecond line",
      });
      const corrected = (await call("GET", path)).items.find(
        (i: any) => i.id === songItem.id,
      );
      assert.equal(corrected.record.data.sourceHash, corrected.sourceHash);
      assert.equal(corrected.slides[0].text, "Corrected line");
      const invalid = await raw("PUT", `${path}/items/${ids[0]}`, {
        revision: 2,
        sourceHash: "",
        data: {
          style: defaultStyle,
          slides: [],
          theme: { themeId: randomUUID(), overrides: {} },
        },
      });
      assert.equal(invalid.statusCode, 400);
      const renamed = await call("PUT", `/api/slides/themes/${theme.id}`, {
        name: "Renamed worship",
        revision: changed.revision,
        style: changed.style,
      });
      assert.equal(renamed.name, "Renamed worship");
      assert.equal((await call("GET", path)).items[0].theme.themeId, theme.id);
      assert.equal(
        (
          await raw("DELETE", `/api/slides/themes/${theme.id}`, {
            revision: changed.revision,
          })
        ).statusCode,
        409,
      );
      assert.equal(
        (
          await raw("DELETE", `/api/slides/themes/${churchDefaultThemeId}`, {
            revision: fixed.revision + 1,
          })
        ).statusCode,
        400,
      );
      const fallback = await call("POST", "/api/slides/themes", {
        name: "Service fallback",
        style: { ...appearance, font: "verdana" },
      });
      const serviceType = await call("POST", "/api/service-types", {
        name: "Sunday",
        defaultThemeId: fallback.id,
      });
      let typed = await call("POST", "/api/services", {
        title: "Typed",
        serviceDate: "2026-11-22",
        serviceTypeId: serviceType.id,
      });
      typed = await call("POST", `/api/services/${typed.id}/items`, {
        revision: typed.revision,
        item: { kind: "other", title: "Linked item" },
      });
      const typedPath = `/api/slides/services/${typed.id}`;
      await call("PUT", `${typedPath}/items/${typed.items[0].id}`, {
        revision: 0,
        sourceHash: "",
        data: {
          style: defaultStyle,
          theme: { themeId: theme.id, overrides: { foreground: "#123456" } },
          slides: [{ id: randomUUID(), text: "Keep this" }],
        },
      });
      const beforeDelete = await call("GET", "/api/slides/themes");
      const deletionPush = new Promise<any>((resolve, reject) => {
        const timeout = setTimeout(() => {
          socket!.off("message", listener);
          reject(new Error("No theme deletion was pushed"));
        }, 3000);
        const listener = (bytes: any) => {
          const event = JSON.parse(String(bytes));
          if (
            event.type === "snapshot" &&
            event.themes?.revision > beforeDelete.revision &&
            !event.themes.themes.some((row: any) => row.id === theme.id)
          ) {
            clearTimeout(timeout);
            socket!.off("message", listener);
            resolve(event);
          }
        };
        socket!.on("message", listener);
      });
      await call("DELETE", `/api/slides/themes/${theme.id}`, {
        revision: renamed.revision,
      });
      assert.equal((await deletionPush).room.items[0].style.font, "times");
      room = await call("GET", path);
      assert.equal(room.items[0].style.font, "times");
      assert.ok(!("breaks" in room.items[0].style));
      assert.equal(
        room.items[1].style.font,
        "verdana",
        "Custom formatting is unchanged",
      );
      assert.ok(
        room.items
          .filter((row: any) => row.kind === "song")
          .every((row: any) => row.style.allCaps && row.style.font === "times"),
      );
      let typedRoom = await call("GET", typedPath);
      assert.equal(typedRoom.items[0].style.font, "verdana");
      assert.equal(typedRoom.items[0].style.foreground, "#123456");
      assert.equal(typedRoom.items[0].slides[0].text, "Keep this");
      assert.equal(
        (await call("GET", `/api/slides/output/${plan.id}`)).output.style.font,
        "google:Inter",
        "Live snapshot stays unchanged by theme deletion",
      );
      await call("DELETE", `/api/slides/themes/${fallback.id}`, {
        revision: fallback.revision,
      });
      typedRoom = await call("GET", typedPath);
      assert.equal(typedRoom.items[0].style.font, "times");
      assert.equal(
        (await call("GET", "/api/service-types")).types.find(
          (row: any) => row.id === serviceType.id,
        ).defaultThemeId,
        churchDefaultThemeId,
      );
      assert.equal(
        (
          await raw("DELETE", `/api/slides/themes/${theme.id}`, {
            revision: renamed.revision,
          })
        ).statusCode,
        404,
      );
      socket.close();
      await once(socket, "close");
      socket = undefined;
      await app.close();
      app = await buildApp(c.db, dir);
      assert.equal((await call("GET", path)).items[0].style.font, "times");
    } finally {
      socket?.terminate();
      await app?.close();
      await c?.close();
      if (created)
        await admin.db.execute(sql`DROP DATABASE ${sql.identifier(database)}`);
      await admin.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
);

test(
  "fixed Church default migration preserves both legacy default modes and live/custom snapshots",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    const admin = connect(process.env.TEST_DATABASE_URL!),
      database = "themes_migration_" + randomUUID().replaceAll("-", "");
    const dir = await mkdtemp(join(tmpdir(), "fixed-theme-"));
    let c: ReturnType<typeof connect> | undefined,
      created = false;
    try {
      await admin.db.execute(sql`CREATE DATABASE ${sql.identifier(database)}`);
      created = true;
      const url = new URL(process.env.TEST_DATABASE_URL!);
      url.pathname = "/" + database;
      c = connect(url.toString());
      const source = fileURLToPath(
          new URL("../../../packages/database/drizzle", import.meta.url),
        ),
        older = join(dir, "old");
      await mkdir(join(older, "meta"), { recursive: true });
      const journal = JSON.parse(
        await readFile(join(source, "meta/_journal.json"), "utf8"),
      );
      journal.entries = journal.entries.filter((entry: any) => entry.idx < 9);
      await writeFile(
        join(older, "meta/_journal.json"),
        JSON.stringify(journal),
      );
      for (const entry of journal.entries)
        await writeFile(
          join(older, entry.tag + ".sql"),
          await readFile(join(source, entry.tag + ".sql")),
        );
      await migrate(c.db, { migrationsFolder: older });
      const other = randomUUID();
      await c.db.execute(
        sql`UPDATE slide_themes SET style='{"font":"georgia"}'::jsonb WHERE id=${churchDefaultThemeId}`,
      );
      await c.db.execute(
        sql`INSERT INTO slide_themes(id,name,style,updated_by) VALUES (${other},'Another theme','{"font":"verdana"}'::jsonb,'test')`,
      );
      await c.db.execute(
        sql`UPDATE slide_theme_settings SET default_theme_id=${other} WHERE id='church'`,
      );
      const following = {
          style: defaultStyle,
          theme: { themeId: null, overrides: { foreground: "#ff0000" } },
          slides: [],
        },
        direct = {
          ...following,
          theme: {
            themeId: churchDefaultThemeId,
            overrides: { foreground: "#ff0000" },
          },
        },
        custom = { style: { ...defaultStyle, font: "times" }, slides: [] },
        live = {
          text: "Live snapshot",
          style: { ...defaultStyle, font: "georgia" },
          blank: false,
        };
      for (const [key, data] of [
        ["item:following", following],
        ["song:direct", direct],
        ["item:custom", custom],
        ["live:test", live],
      ] as const)
        await c.db.execute(
          sql`INSERT INTO slide_records(key,data,updated_by) VALUES (${key},${JSON.stringify(data)}::jsonb,'test')`,
        );
      await migrate(c.db, { migrationsFolder: source });
      const rows = await c.db.execute(sql`SELECT key,data FROM slide_records`);
      const record = (key: string) =>
        rows.find((row: any) => row.key === key)!.data as any;
      assert.equal(
        record("item:following").theme.themeId,
        churchDefaultThemeId,
      );
      assert.notEqual(
        record("song:direct").theme.themeId,
        churchDefaultThemeId,
      );
      assert.deepEqual(record("item:custom"), custom);
      assert.deepEqual(record("live:test"), live);
      assert.equal(
        record("item:following").theme.overrides.foreground,
        "#ff0000",
      );
      const { themeCatalog } = await import("../src/modules/slide-themes.js");
      const catalog = await themeCatalog(c.db);
      assert.equal(
        catalog.themes.filter((row) => row.name === "Default").length,
        1,
      );
      assert.equal(
        catalog.themes.find((row) => row.id === churchDefaultThemeId)!.style
          .font,
        "verdana",
      );
      assert.equal(
        catalog.themes.find(
          (row) => row.id === record("song:direct").theme.themeId,
        )!.style.font,
        "georgia",
      );
      const gone = await c.db.execute(
        sql`SELECT to_regclass('public.slide_theme_settings') AS old_settings`,
      );
      assert.equal(gone[0].old_settings, null);
    } finally {
      await c?.close();
      if (created)
        await admin.db.execute(sql`DROP DATABASE ${sql.identifier(database)}`);
      await admin.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
