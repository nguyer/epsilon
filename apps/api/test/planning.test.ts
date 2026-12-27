import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inArray } from "drizzle-orm";
import { connect, services, songs } from "@church/database";
import { buildApp } from "./auth-fixture.js";
import {
  serviceInput,
  serviceItemInput,
  orderInput,
  type ServiceDetail,
} from "@church/planning-model";
test("planning contracts reject impossible dates and inconsistent song references", () => {
  assert.equal(
    serviceInput.safeParse({ title: "Sunday", serviceDate: "2026-02-30" })
      .success,
    false,
  );
  assert.equal(
    serviceInput.safeParse({
      title: "Sunday",
      serviceDate: "2028-02-29",
      startTime: "23:59",
    }).success,
    true,
  );
  assert.equal(
    serviceInput.safeParse({
      title: "Sunday",
      serviceDate: "2026-11-22",
      startTime: "25:00",
    }).success,
    false,
  );
  assert.equal(
    serviceItemInput.safeParse({ kind: "song", title: "Opening" }).success,
    false,
  );
  assert.equal(
    serviceItemInput.safeParse({ kind: "prayer", title: "   " }).success,
    false,
  );
  assert.equal(
    serviceItemInput.safeParse({
      kind: "reading",
      title: "Reading",
      arrangementId: "00000000-0000-4000-8000-000000000001",
    }).success,
    false,
  );
  const arrangementId = "00000000-0000-4000-8000-000000000001";
  assert.equal(
    serviceItemInput.safeParse({
      kind: "song",
      arrangementId,
      scheduledKey: "C#",
    }).success,
    true,
  );
  assert.equal(
    serviceItemInput.safeParse({
      kind: "song",
      arrangementId,
      scheduledKey: "H",
    }).success,
    false,
  );
  assert.equal(
    serviceItemInput.safeParse({
      kind: "song",
      placeholder: true,
      scheduledKey: "D",
    }).success,
    false,
  );
  assert.equal(
    serviceItemInput.safeParse({
      kind: "prayer",
      title: "Prayer",
      scheduledKey: "D",
    }).success,
    false,
  );
  assert.equal(
    orderInput.safeParse({
      revision: 1,
      itemIds: [
        "00000000-0000-4000-8000-000000000001",
        "00000000-0000-4000-8000-000000000001",
      ],
    }).success,
    false,
  );
});
test(
  "PostgreSQL service lifecycle, exact ordering and conflict protection",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.NODE_ENV = "test";
    const connection = connect(process.env.TEST_DATABASE_URL!),
      dir = await mkdtemp(join(tmpdir(), "church-planner-"));
    let app = await buildApp(connection.db, dir);
    const serviceIds: string[] = [],
      songIds: string[] = [];
    try {
      const bad = await app.inject({
        method: "POST",
        url: "/api/services",
        payload: { title: "Invalid date", serviceDate: "2026-02-30" },
      });
      assert.equal(bad.statusCode, 400);
      assert.equal(
        (await app.inject("/api/services/not-a-uuid")).statusCode,
        400,
      );
      assert.equal(
        (await app.inject("/api/services/00000000-0000-4000-8000-000000000000"))
          .statusCode,
        404,
      );
      async function createService(title: string) {
        const response = await app.inject({
          method: "POST",
          url: "/api/services",
          payload: { title, serviceDate: "2026-11-22", startTime: "09:00" },
        });
        assert.equal(response.statusCode, 201);
        const service = response.json<ServiceDetail>();
        serviceIds.push(service.id);
        return service;
      }
      let plan = await createService("Planner integration fixture");
      let other = await createService("Other planner fixture");
      const arrangements: string[] = [];
      for (const title of [
        "Planner fixture hymn A",
        "Planner fixture hymn B",
      ]) {
        const song = await app.inject({
          method: "POST",
          url: "/api/songs",
          payload: { title },
        });
        assert.equal(song.statusCode, 201);
        songIds.push(song.json().id);
        const arrangement = await app.inject({
          method: "POST",
          url: `/api/songs/${song.json().id}/arrangements`,
          payload: {
            name: "Fixture arrangement",
            musicalKey: "G",
            bpm: 74,
            chart: `{title: Hidden chart title}\n[Verso]\nA[G]men ${title.at(-1)}\n[Interludio]\n[G] [C]\n{start_of_chorus}\n{comment: Sing together}\n[D]Alleluia\n{end_of_chorus}\n{start_of_chorus label="Coro final"}\n[D]Amén\n{end_of_chorus}\n{chorus: Repetición}`,
          },
        });
        assert.equal(arrangement.statusCode, 201);
        arrangements.push(arrangement.json().id);
      }
      async function mutate(
        s: ServiceDetail,
        path: string,
        method: string,
        data: object,
      ) {
        const response = await app.inject({
          method: method as "POST",
          url: `/api/services/${s.id}${path}`,
          payload: { revision: s.revision, ...data },
        });
        assert.ok(
          response.statusCode === 200 || response.statusCode === 201,
          response.body,
        );
        return response.json<ServiceDetail>();
      }
      const offline = await mutate(
        await createService("Offline fixture"),
        "/items",
        "POST",
        { item: { kind: "prayer", title: "Opening" } },
      );
      const original = offline.items[0].id;
      const draft = {
        revision: offline.revision,
        heading: { title: "Updated", serviceDate: "2026-11-22" },
        items: [
          { id: original, item: { kind: "reading", title: "Read" } },
          {
            item: {
              kind: "song",
              arrangementId: arrangements[0],
              scheduledKey: "Ab",
            },
          },
          { copyFrom: original, item: { kind: "prayer", title: "Copy" } },
        ],
        removed: [],
      };
      const apply = (payload: object) =>
        app.inject({
          method: "PUT",
          url: "/api/services/" + offline.id + "/offline",
          payload,
        });
      assert.equal((await apply({ ...draft, items: [] })).statusCode, 409);
      assert.equal(
        (
          await apply({
            ...draft,
            items: [
              draft.items[0],
              {
                item: {
                  kind: "song",
                  arrangementId: "00000000-0000-4000-8000-000000000002",
                },
              },
            ],
          })
        ).statusCode,
        404,
      );
      assert.equal(
        (await app.inject("/api/services/" + offline.id)).json().items[0].title,
        "Opening",
      );
      const success = await apply(draft);
      assert.equal(success.statusCode, 200, success.body);
      const published = success.json<ServiceDetail>();
      assert.equal(published.revision, offline.revision + 1);
      assert.deepEqual(
        published.items.map((item) => item.title),
        ["Read", "", "Copy"],
      );
      assert.equal(published.items[1].scheduledKey, "Ab");
      assert.equal((await apply(draft)).statusCode, 409);
      const catalog = await app.inject("/api/songs?planning=true");
      assert.equal(catalog.statusCode, 200);
      assert.ok(
        catalog
          .json()
          .find((song: { id: string }) => song.id === songIds[0])
          .arrangements.some(
            (arr: { id: string }) => arr.id === arrangements[0],
          ),
      );
      plan = await mutate(plan, "/items", "POST", {
        item: {
          kind: "prayer",
          title: "Opening prayer",
          durationMinutes: 3,
          notes: "Welcome everyone",
        },
      });
      plan = await mutate(plan, "/items", "POST", {
        item: {
          kind: "song",
          arrangementId: arrangements[0],
          durationMinutes: 5,
        },
      });
      plan = await mutate(plan, "/items", "POST", {
        item: {
          kind: "reading",
          title: "Scripture reading",
          notes: "Reading reference",
          durationMinutes: 4,
        },
      });
      const lyrics = await app.inject(`/api/services/${plan.id}/lyrics`);
      assert.equal(lyrics.statusCode, 200);
      assert.deepEqual(lyrics.json(), [
        {
          itemId: plan.items[1].id,
          title: "Planner fixture hymn A",
          stanzas: [
            { heading: "Verso", text: "Amen A" },
            { heading: "Interludio", text: "" },
            { heading: "Chorus", text: "Alleluia" },
            { heading: "Coro final", text: "Amén" },
            { heading: "Repetición", text: "Amén" },
          ],
        },
      ]);
      assert.equal(plan.items[1].songTitle, "Planner fixture hymn A");
      assert.equal(plan.items[1].musicalKey, "G");
      assert.equal(plan.items[1].scheduledKey, null);
      const songItem = plan.items[1].id;
      plan = await mutate(plan, "/items/" + songItem, "PUT", {
        item: {
          kind: "song",
          arrangementId: arrangements[1],
          scheduledKey: "Bb",
          notes: "Transition into prayer",
          durationMinutes: 6,
        },
      });
      assert.equal(plan.items[1].songId, songIds[1]);
      assert.equal(plan.items[1].scheduledKey, "Bb");
      assert.equal(plan.items[1].musicalKey, "Bb");
      assert.equal(
        (await app.inject("/api/songs/" + songIds[1]))
          .json()
          .arrangements.find((a: { id: string }) => a.id === arrangements[1])
          .musicalKey,
        "G",
      );
      assert.equal(plan.items[1].notes, "Transition into prayer");
      other = await mutate(other, "/items", "POST", {
        item: { kind: "announcement", title: "Other service notice" },
      });
      const beforeInvalid = plan;
      for (const itemIds of [
        [],
        [plan.items[0].id, plan.items[0].id, plan.items[2].id],
        [plan.items[0].id, plan.items[1].id, other.items[0].id],
      ]) {
        const invalid = await app.inject({
          method: "PUT",
          url: `/api/services/${plan.id}/order`,
          payload: { revision: plan.revision, itemIds },
        });
        assert.equal(invalid.statusCode, 400);
        const current = (
          await app.inject(`/api/services/${plan.id}`)
        ).json<ServiceDetail>();
        assert.equal(current.revision, beforeInvalid.revision);
        assert.deepEqual(
          current.items.map((i) => i.id),
          beforeInvalid.items.map((i) => i.id),
        );
      }
      const missingArr = await app.inject({
        method: "POST",
        url: `/api/services/${plan.id}/items`,
        payload: {
          revision: plan.revision,
          item: {
            kind: "song",
            arrangementId: "00000000-0000-4000-8000-000000000000",
          },
        },
      });
      assert.equal(missingArr.statusCode, 404);
      const crossItem = await app.inject({
        method: "DELETE",
        url: `/api/services/${plan.id}/items/${other.items[0].id}`,
        payload: { revision: plan.revision },
      });
      assert.equal(crossItem.statusCode, 404);
      const reversed = plan.items.map((i) => i.id).reverse();
      plan = await mutate(plan, "/order", "PUT", { itemIds: reversed });
      assert.deepEqual(
        plan.items.map((i) => i.id),
        reversed,
      );
      assert.deepEqual(
        plan.items.map((i) => i.position),
        [0, 1, 2],
      );
      plan = await mutate(plan, "", "PUT", {
        title: "Updated planner fixture",
        serviceDate: "2026-11-29",
        startTime: "10:30",
        location: "Main room",
        notes: "Service notes",
      });
      await app.close();
      app = await buildApp(connection.db, dir);
      plan = (await app.inject(`/api/services/${plan.id}`)).json();
      assert.equal(plan.startTime, "10:30");
      assert.equal(plan.location, "Main room");
      assert.deepEqual(
        plan.items.map((i) => i.id),
        reversed,
      );
      const source = structuredClone(plan);
      const duplicate = await app.inject({
        method: "POST",
        url: `/api/services/${plan.id}/duplicate`,
        payload: {
          revision: plan.revision,
          title: "Copied service",
          serviceDate: "2026-12-06",
        },
      });
      assert.equal(duplicate.statusCode, 201);
      let copy: ServiceDetail = duplicate.json();
      serviceIds.push(copy.id);
      assert.notEqual(copy.id, source.id);
      assert.equal(copy.archivedAt, null);
      assert.equal(copy.startTime, source.startTime);
      assert.equal(copy.notes, source.notes);
      assert.equal(copy.location, source.location);
      assert.deepEqual(
        copy.items.map(({ id, serviceId, ...item }) => item),
        source.items.map(({ id, serviceId, ...item }) => item),
      );
      assert.ok(
        copy.items.every(
          (item) => !source.items.some((other) => other.id === item.id),
        ),
      );
      const archive = await app.inject({
        method: "POST",
        url: `/api/services/${copy.id}/archive`,
        payload: { revision: copy.revision, archived: true },
      });
      assert.equal(archive.statusCode, 200);
      copy = archive.json();
      assert.ok(copy.archivedAt);
      assert.equal(
        (await app.inject("/api/services"))
          .json()
          .some((s: ServiceDetail) => s.id === copy.id),
        false,
      );
      assert.equal(
        (await app.inject("/api/services?archived=archived"))
          .json()
          .some((s: ServiceDetail) => s.id === copy.id),
        true,
      );
      assert.equal(
        (await app.inject("/api/services?archived=all"))
          .json()
          .some((s: ServiceDetail) => s.id === copy.id),
        true,
      );
      assert.equal(
        (
          await app.inject({
            method: "PUT",
            url: `/api/services/${copy.id}/order`,
            payload: {
              revision: copy.revision,
              itemIds: copy.items.map((i) => i.id),
            },
          })
        ).statusCode,
        409,
      );
      assert.equal(
        (
          await app.inject({
            method: "POST",
            url: `/api/services/${copy.id}/archive`,
            payload: { revision: copy.revision - 1, archived: false },
          })
        ).statusCode,
        409,
      );
      const archivedDuplicate = await app.inject({
        method: "POST",
        url: `/api/services/${copy.id}/duplicate`,
        payload: {
          revision: copy.revision,
          title: "From archive",
          serviceDate: "2026-12-13",
        },
      });
      assert.equal(archivedDuplicate.statusCode, 201);
      serviceIds.push(archivedDuplicate.json().id);
      assert.equal(archivedDuplicate.json().archivedAt, null);
      const restore = await app.inject({
        method: "POST",
        url: `/api/services/${copy.id}/archive`,
        payload: { revision: copy.revision, archived: false },
      });
      assert.equal(restore.statusCode, 200);
      copy = restore.json();
      assert.equal(copy.archivedAt, null);
      copy = await mutate(copy, "/items/" + copy.items[0].id, "DELETE", {});
      assert.equal(copy.items.length, source.items.length - 1);
      assert.deepEqual(
        (await app.inject(`/api/services/${source.id}`)).json(),
        source,
      );
      assert.equal(
        (
          await app.inject({
            method: "POST",
            url: `/api/services/${plan.id}/duplicate`,
            payload: {
              revision: plan.revision - 1,
              title: "Stale",
              serviceDate: "2026-12-06",
            },
          })
        ).statusCode,
        409,
      );
      const expectedRevision = plan.revision;
      const concurrent = await Promise.all(
        ["First editor", "Second editor"].map((title) =>
          app.inject({
            method: "PUT",
            url: `/api/services/${plan.id}`,
            payload: {
              title,
              serviceDate: "2026-11-29",
              revision: expectedRevision,
            },
          }),
        ),
      );
      assert.deepEqual(
        concurrent.map((response) => response.statusCode).sort(),
        [200, 409],
      );
      plan = (await app.inject(`/api/services/${plan.id}`)).json();
      assert.equal(plan.revision, expectedRevision + 1);
      assert.deepEqual(
        plan.items.map((i) => i.id),
        reversed,
      );
      plan = await mutate(plan, "/items/" + songItem, "DELETE", {});
      assert.equal(plan.items.length, 2);
      assert.deepEqual(
        plan.items.map((i) => i.position),
        [0, 1],
      );
      assert.equal(
        (await app.inject(`/api/services/${other.id}`)).json().items.length,
        1,
      );
      assert.ok(
        (await app.inject("/api/services"))
          .json()
          .some((s: { id: string }) => s.id === plan.id),
      );
    } finally {
      await app.close();
      if (serviceIds.length)
        await connection.db
          .delete(services)
          .where(inArray(services.id, serviceIds));
      if (songIds.length)
        await connection.db.delete(songs).where(inArray(songs.id, songIds));
      await connection.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
