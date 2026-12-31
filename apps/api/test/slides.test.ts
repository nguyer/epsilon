import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import {
  connect,
  songs,
  services,
  slideRecords,
  slideOperators,
} from "@church/database";
import { buildApp } from "./auth-fixture.js";
import {
  customInput,
  styleInput,
  lyricLines,
  lyricSlides,
  defaultStyle,
  type Room,
} from "@church/slides-model";
test("ChordPro projection omits chords and metadata, respects sections and expands chorus repeats", () => {
  const chart =
    "{title: Hidden title}\n{artist: Author}\n{start_of_tab}\ne--0--\n{end_of_tab}\n{start_of_verse: Verse 1}\n[C]First [G]line\n[C] [G]\nSecond line\n{end_of_verse}\n{soc: Chorus}\nSing [C]together\n{eoc}\n{chorus}";
  const parsed = lyricLines(chart);
  assert.deepEqual(
    parsed.lines.map((l) => l.text),
    ["First line", "Second line", "Sing together", "Sing together"],
  );
  assert.equal(lyricSlides(parsed.lines, defaultStyle).length, 3);
  assert.equal(
    lyricSlides(
      parsed.lines,
      styleInput.parse({ ...defaultStyle, breaks: [1] }),
    ).length,
    3,
  );
  assert.equal(
    lyricLines("[Intro]\n[C] [G]\n[Verse]\n[C]Only lyrics").lines.find(
      (line) => line.text,
    )?.text,
    "Only lyrics",
  );
  assert.equal(lyricLines("").lines.length, 0);
});
test(
  "slides operator sessions, concurrent edits, reuse and live snapshots",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.NODE_ENV = "test";
    const connection = connect(process.env.TEST_DATABASE_URL!),
      dir = await mkdtemp(join(tmpdir(), "slides-test-"));
    let app = await buildApp(connection.db, dir);
    const ids: string[] = [],
      serviceIds: string[] = [],
      names: string[] = [],
      keys: string[] = [];
    async function call(
      method: any,
      url: string,
      payload?: unknown,
      token?: string,
    ) {
      return app.inject({
        method,
        url,
        payload: payload as any,
        headers: token ? { authorization: "Bearer " + token } : {},
      });
    }
    try {
      const tokens: string[] = [];
      for (let n = 0; n < 2; n++) {
        const name = "slides-" + randomUUID().slice(0, 12);
        names.push(name);
        const res = await call("POST", "/api/slides/auth/register", {
          name,
          password: "temporary-test-password",
        });
        assert.equal(res.statusCode, 201);
        tokens.push(res.json().token);
      }
      assert.equal(
        (
          await call("POST", "/api/slides/auth/login", {
            name: names[0],
            password: "wrong-test-password",
          })
        ).statusCode,
        401,
      );
      assert.equal(
        (
          await call("POST", "/api/slides/auth/login", {
            name: names[0],
            password: "temporary-test-password",
          })
        ).statusCode,
        200,
      );
      const song = (
        await call("POST", "/api/songs", {
          title: "Slides fixture",
          lyrics: "WRONG LEGACY LYRICS",
        })
      ).json();
      ids.push(song.id);
      const arr = (
        await call("POST", `/api/songs/${song.id}/arrangements`, {
          name: "Fixture",
          musicalKey: "C",
          chart: "{sov: Verse}\n[C]One\nTwo\nThree\nFour\n{eov}",
        })
      ).json();
      keys.push(`song:${arr.id}`);
      for (let n = 0; n < 2; n++) {
        let plan = (
          await call("POST", "/api/services", {
            title: "Slides fixture",
            serviceDate: "2026-11-22",
          })
        ).json();
        serviceIds.push(plan.id);
        keys.push(`live:${plan.id}`);
        plan = (
          await call("POST", `/api/services/${plan.id}/items`, {
            revision: plan.revision,
            item: { kind: "song", arrangementId: arr.id },
          })
        ).json();
        plan = (
          await call("POST", `/api/services/${plan.id}/items`, {
            revision: plan.revision,
            item: { kind: "prayer", title: "Prayer time" },
          })
        ).json();
        keys.push(`item:${plan.items[1].id}`);
      }
      const base = `/api/slides/services/${serviceIds[0]}`;
      assert.equal((await call("GET", base)).statusCode, 401);
      let room: Room = (await call("GET", base, undefined, tokens[0])).json();
      assert.equal(room.items.length, 2);
      assert.equal(room.items[1].slides.length, 0);
      assert.equal(room.items[0].slides[0].text, "One\nTwo\nThree\nFour");
      const item = room.items[0],
        prayer = room.items[1];
      await connection.db
        .update(slideOperators)
        .set({ userType: "User", appAccess: ["slides", "plans"] })
        .where(eq(slideOperators.name, names[1]));
      const songPath = base + "/items/" + item.id;
      const styleChange = {
        revision: 0,
        sourceHash: item.sourceHash,
        data: defaultStyle,
      };
      assert.equal(
        (await call("PUT", songPath + "/audio-actions", styleChange, tokens[1]))
          .statusCode,
        403,
      );
      assert.equal(
        (
          await call(
            "PUT",
            songPath + "/output-themes",
            { revision: 0, overrides: {} },
            tokens[1],
          )
        ).statusCode,
        200,
      );
      assert.equal(
        (
          await call(
            "PUT",
            songPath,
            { ...styleChange, data: { ...defaultStyle, lyrics: "Injected" } },
            tokens[1],
          )
        ).statusCode,
        400,
      );
      assert.equal(
        (await call("PUT", songPath, styleChange, tokens[1])).statusCode,
        200,
      );
      await connection.db
        .update(slideOperators)
        .set({ userType: "Admin" })
        .where(eq(slideOperators.name, names[1]));
      const changes = await Promise.all(
        tokens.map((token) =>
          call(
            "PUT",
            `${base}/items/${item.id}`,
            {
              revision: 1,
              sourceHash: item.sourceHash,
              data: { ...defaultStyle, linesPerSlide: 2 },
            },
            token,
          ),
        ),
      );
      assert.deepEqual(changes.map((r) => r.statusCode).sort(), [200, 409]);
      const unrelated = await call(
        "PUT",
        `${base}/items/${prayer.id}`,
        {
          revision: 0,
          sourceHash: prayer.sourceHash,
          data: {
            style: defaultStyle,
            slides: [{ id: randomUUID(), text: "Let us pray" }],
          },
        },
        tokens[1],
      );
      assert.equal(unrelated.statusCode, 200);
      room = (await call("GET", base, undefined, tokens[1])).json();
      assert.equal(room.items[0].slides.length, 2);
      const another: Room = (
        await call(
          "GET",
          `/api/slides/services/${serviceIds[1]}`,
          undefined,
          tokens[0],
        )
      ).json();
      assert.equal(another.items[0].style.linesPerSlide, 2);
      assert.equal(another.items[1].slides.length, 0);
      assert.equal(
        (
          await call(
            "PUT",
            `${base}/items/${item.id}`,
            {
              revision: 2,
              sourceHash: item.sourceHash,
              data: { ...defaultStyle, lyrics: "Injected" },
            },
            tokens[0],
          )
        ).statusCode,
        400,
      );
      const livePayload = {
        revision: 0,
        itemId: item.id,
        slideId: room.items[0].slides[0].id,
        itemRevision: 2,
        sourceHash: item.sourceHash,
      };
      assert.equal(
        (await call("PUT", base + "/live", livePayload, tokens[0])).statusCode,
        200,
      );
      assert.equal(
        (await call("PUT", base + "/live", livePayload, tokens[1])).statusCode,
        409,
      );
      assert.equal(
        (await call("GET", `/api/slides/output/${serviceIds[0]}`)).json().output
          .text,
        "One\nTwo",
      );
      // Presence lifecycle is exercised by the WebSocket integration tests.
      await call("PUT", `/api/arrangements/${arr.id}`, {
        name: "Fixture",
        musicalKey: "C",
        chart: "[G]New library lyrics",
      });
      assert.equal(
        (await call("GET", `/api/slides/output/${serviceIds[0]}`)).json().output
          .text,
        "One\nTwo",
      );
      assert.equal(
        (
          await call(
            "PUT",
            `${base}/items/${item.id}`,
            { revision: 2, sourceHash: item.sourceHash, data: defaultStyle },
            tokens[1],
          )
        ).statusCode,
        409,
      );
      room = (await call("GET", base, undefined, tokens[0])).json();
      assert.equal(room.items[0].slides[0].text, "New library lyrics");
      assert.ok(
        room.items[0].warnings.some((w) => w.includes("chart changed")),
      );
      const reviewed = room.items[0];
      const acknowledged = await call(
        "PUT",
        `${base}/items/${reviewed.id}`,
        {
          revision: reviewed.record.revision,
          sourceHash: reviewed.sourceHash,
          data: reviewed.theme
            ? { style: reviewed.style, theme: reviewed.theme }
            : reviewed.style,
        },
        tokens[0],
      );
      assert.equal(acknowledged.statusCode, 200, acknowledged.body);
      const afterReview = (
        await call("GET", base, undefined, tokens[0])
      ).json();
      assert.ok(
        !afterReview.items[0].warnings.some((w: string) =>
          w.includes("chart changed"),
        ),
      );
      assert.deepEqual(afterReview.items[0].style, reviewed.style);
      assert.equal(
        afterReview.items[0].record.data.sourceHash,
        reviewed.sourceHash,
      );
      assert.deepEqual(afterReview.live, room.live);
      assert.equal(
        (
          await call(
            "PUT",
            base + "/live",
            { revision: 1, blank: true },
            tokens[1],
          )
        ).statusCode,
        200,
      );
      await app.close();
      app = await buildApp(connection.db, dir);
      assert.equal(
        (await call("GET", `/api/slides/output/${serviceIds[0]}`)).json().output
          .blank,
        true,
      );
      assert.equal(
        (await call("GET", base, undefined, tokens[0])).json().items[0].style
          .linesPerSlide,
        2,
      );
      await call("POST", "/api/slides/auth/logout", undefined, tokens[0]);
      assert.equal(
        (await call("GET", base, undefined, tokens[0])).statusCode,
        401,
      );
    } finally {
      await app.close();
      if (keys.length)
        await connection.db
          .delete(slideRecords)
          .where(inArray(slideRecords.key, keys));
      if (serviceIds.length)
        await connection.db
          .delete(services)
          .where(inArray(services.id, serviceIds));
      if (ids.length)
        await connection.db.delete(songs).where(inArray(songs.id, ids));
      if (names.length)
        await connection.db
          .delete(slideOperators)
          .where(inArray(slideOperators.name, names));
      await connection.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
);

test("custom slides have text and IDs without per-slide labels", () => {
  const slide = { id: randomUUID(), text: "Welcome" };
  assert.deepEqual(
    customInput.parse({ slides: [slide], style: defaultStyle }).slides,
    [slide],
  );
  assert.equal(
    customInput.safeParse({
      slides: [{ ...slide, title: "Obsolete" }],
      style: defaultStyle,
    }).success,
    false,
  );
});
test(
  "label migration preserves slide content, order and formatting and is idempotent",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    const connection = connect(process.env.TEST_DATABASE_URL!);
    const migration = await readFile(
      new URL(
        "../../../packages/database/drizzle/0006_remove_slide_labels.sql",
        import.meta.url,
      ),
      "utf8",
    );
    try {
      await connection.db.transaction(async (tx) => {
        // Shadow the production table on this connection: no user records are touched.
        await tx.execute(
          sql`CREATE TEMP TABLE slide_records (key text PRIMARY KEY, data jsonb, revision integer, updated_at timestamptz) ON COMMIT DROP`,
        );
        const before = {
          slides: [
            { id: randomUUID(), title: "First", text: "Hello" },
            { id: randomUUID(), title: "Second", text: "Goodbye" },
          ],
          style: defaultStyle,
        };
        const expected = {
          ...before,
          slides: before.slides.map(({ title, ...slide }) => slide),
        };
        for (const key of ["item:test", "song:test", "live:test"])
          await tx.execute(
            sql`INSERT INTO slide_records VALUES (${key}, ${JSON.stringify(before)}::jsonb, 4, now())`,
          );
        await tx.execute(sql.raw(migration));
        let rows = await tx.execute(
          sql`SELECT key, data, revision FROM slide_records ORDER BY key`,
        );
        assert.deepEqual(rows[0].data, expected);
        assert.equal(rows[0].revision, 5);
        for (const row of rows.slice(1)) {
          assert.deepEqual(row.data, before);
          assert.equal(row.revision, 4);
        }
        await tx.execute(sql.raw(migration));
        rows = await tx.execute(
          sql`SELECT data, revision FROM slide_records WHERE key = 'item:test'`,
        );
        assert.deepEqual(rows[0].data, expected);
        assert.equal(rows[0].revision, 5);
      });
    } finally {
      await connection.close();
    }
  },
);
