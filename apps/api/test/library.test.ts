import { test } from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  resources,
  fileTransfers,
  arrangementArtwork,
  arrangements,
  connect,
  services,
  serviceItems,
  serviceTypes,
  slideThemes,
  slideOperators,
  songFolders,
  songs,
} from "@church/database";
import { eq, inArray } from "drizzle-orm";
import { buildApp } from "./auth-fixture.js";
import {
  songInput,
  arrangementInput,
  type SongSchedulingHistory,
} from "@church/music-model";
import { profilePhoto } from "../src/modules/profile-photo.js";

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVZkAAAAASUVORK5CYII=",
  "base64",
);

test("album art normalizes repeat uploads and rejects unsupported images", async () => {
  const artwork = await profilePhoto(png, true);
  assert.deepEqual(artwork.subarray(0, 2), Buffer.from([0xff, 0xd8]));
  assert.deepEqual(await profilePhoto(png, true), artwork);
  await assert.rejects(profilePhoto(Buffer.from("<svg/>"), true), {
    statusCode: 415,
    message: "Choose PNG, JPEG or WebP album art.",
  });
});

test("music input boundaries", () => {
  assert.equal(songInput.safeParse({ title: "   " }).success, false);
  assert.equal(
    arrangementInput.safeParse({ name: "Live", musicalKey: "H" }).success,
    false,
  );
  assert.equal(
    arrangementInput.safeParse({ name: "Live", musicalKey: "G", bpm: 301 })
      .success,
    false,
  );
  assert.equal(
    arrangementInput.parse({ name: "Live", musicalKey: "Db" }).timeSignature,
    "4/4",
  );
});
test(
  "PostgreSQL library lifecycle and resource persistence",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    const c = connect(process.env.TEST_DATABASE_URL!);
    const dir = await mkdtemp(join(tmpdir(), "church-test-"));
    process.env.NODE_ENV = "test";
    let app = await buildApp(c.db, dir);
    let songId: string | undefined;
    let folderId: string | undefined;
    const serviceIds: string[] = [];
    let serviceTypeId: string | undefined;
    let themeId: string | undefined;
    try {
      assert.equal(
        (
          await app.inject({
            method: "POST",
            url: "/api/songs",
            payload: { title: "" },
          })
        ).statusCode,
        400,
      );
      assert.equal((await app.inject("/api/songs/invalid")).statusCode, 400);
      assert.equal(
        (await app.inject("/api/songs/00000000-0000-4000-8000-000000000000"))
          .statusCode,
        404,
      );
      const folder = await app.inject({
        method: "POST",
        url: "/api/songs/folders",
        payload: { name: "  Sunday songs  " },
      });
      assert.equal(folder.statusCode, 201);
      assert.equal(folder.json().name, "Sunday songs");
      folderId = folder.json().id;
      const duplicateFolder = await app.inject({
        method: "POST",
        url: "/api/songs/folders",
        payload: { name: "sunday songs" },
      });
      assert.equal(duplicateFolder.statusCode, 409);
      const folders = await app.inject("/api/songs/folders");
      assert.equal(folders.statusCode, 200);
      assert.ok(
        folders.json().some((row: { id: string }) => row.id === folderId),
      );
      const created = await app.inject({
        method: "POST",
        url: "/api/songs",
        payload: { title: "Integration hymn", lyrics: "First verse", folderId },
      });
      assert.equal(created.statusCode, 201);
      songId = created.json().id;
      assert.equal(created.json().folderId, folderId);
      const move = async (destination: string | null) =>
        app.inject({
          method: "PATCH",
          url: `/api/songs/${songId}/folder`,
          payload: { folderId: destination },
        });
      assert.equal(
        (await move("00000000-0000-4000-8000-000000000000")).statusCode,
        404,
      );
      const root = await move(null);
      assert.equal(root.statusCode, 200);
      assert.equal(root.json().folderId, null);
      assert.equal((await move(folderId!)).json().folderId, folderId);
      const folderCatalog = await app.inject("/api/songs?summary=true");
      assert.equal(folderCatalog.statusCode, 200);
      const entry = folderCatalog
        .json()
        .find((row: { id: string }) => row.id === songId);
      assert.equal(entry?.folderId, folderId);
      assert.equal(entry?.title, "Integration hymn");
      const arrangement = await app.inject({
        method: "POST",
        url: `/api/songs/${songId}/arrangements`,
        payload: {
          name: "Acoustic",
          musicalKey: "G",
          bpm: 74,
          chart: "[G]Amazing grace",
        },
      });
      assert.equal(arrangement.statusCode, 201);
      const aid = arrangement.json().id;
      const snapshot = await app.inject("/api/songs?summary=true&offline=true");
      const cached = snapshot
        .json()
        .find((row: { id: string }) => row.id === songId);
      assert.equal(cached.arrangements[0].chart, "[G]Amazing grace");
      const plannerName = "offline-" + randomUUID().slice(0, 12);
      const login = await app.inject({
        method: "POST",
        url: "/api/slides/auth/register",
        payload: { name: plannerName, password: "fixture-password-long" },
      });
      const planner = eq(slideOperators.name, plannerName);
      try {
        for (const access of [
          ["plans"],
          ["plans", "slides"],
          ["plans", "slides", "songs"],
        ]) {
          await c.db
            .update(slideOperators)
            .set({ userType: "User", appAccess: access })
            .where(planner);
          const response = await app.inject({
            method: "GET",
            url: "/api/songs?planning=true",
            headers: { authorization: "Bearer " + login.json().token },
          });
          assert.equal(response.statusCode, 200, response.body);
          const part = response
            .json()
            .find((s: { id: string }) => s.id === songId).arrangements[0];
          assert.equal(
            part.chart,
            access.includes("slides") && !access.includes("songs")
              ? "[G]Amazing grace"
              : undefined,
          );
        }
      } finally {
        await c.db.delete(slideOperators).where(planner);
      }
      for (const [kind, base, value] of [
        [
          "song",
          songInput.parse(cached),
          { ...songInput.parse(cached), title: "Offline title" },
        ],
        [
          "arrangement",
          arrangementInput.parse(cached.arrangements[0]),
          {
            ...arrangementInput.parse(cached.arrangements[0]),
            chart: "New chart",
          },
        ],
      ] as const) {
        const save = (before: typeof base, after: typeof base) =>
          app.inject({
            method: "PATCH",
            url: "/api/songs/" + songId + "/offline",
            payload: { kind, id: aid, base: before, value: after },
          });
        assert.equal((await save(base, value)).statusCode, 200);
        assert.equal((await save(base, value)).statusCode, 409);
        assert.equal((await save(value, base)).statusCode, 200);
      }
      const offlineId = randomUUID(),
        transferId = randomUUID(),
        offlineDefaultId = randomUUID(),
        extraId = randomUUID();
      try {
        const create = (payload: Record<string, unknown>) =>
          app.inject({
            method: "PUT",
            url: "/api/songs/" + offlineId + "/offline",
            payload,
          });
        const offlineSong = {
          kind: "song",
          folderId,
          defaultId: offlineDefaultId,
          value: { title: "Offline" },
        };
        const extra = {
          kind: "arrangement",
          id: extraId,
          value: { name: "Band", musicalKey: "C" },
        };
        for (const payload of [offlineSong, extra]) {
          assert.equal((await create(payload)).statusCode, 201);
          assert.equal((await create(payload)).statusCode, 200);
        }
        const url = "/api/songs/transfers/" + transferId;
        const init = () =>
          app.inject({
            method: "PUT",
            url,
            payload: {
              arrangement: extraId,
              kind: "pdf",
              name: "chart.pdf",
              mime: "application/pdf",
              key: "C",
              bytes: 4194309,
            },
          });
        assert.equal((await init()).json().offset, 0);
        const send = async (offset: number, data: Buffer) => {
          const boundary = "epsilon-transfer";
          const posted = await app.inject({
            method: "POST",
            url: url + "?offset=" + offset,
            headers: {
              "content-type": "multipart/form-data; boundary=" + boundary,
            },
            payload: Buffer.concat([
              Buffer.from(
                "--" +
                  boundary +
                  '\r\nContent-Disposition: form-data; name="file"; filename="chunk"\r\nContent-Type: application/octet-stream\r\n\r\n',
              ),
              data,
              Buffer.from("\r\n--" + boundary + "--\r\n"),
            ]),
          });
          assert.equal(posted.statusCode, 200);
          return posted.json().offset;
        };
        assert.equal(
          await send(
            0,
            Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(4194304 - 5)]),
          ),
          4194304,
        );
        assert.equal((await init()).json().offset, 4194304);
        assert.equal(await send(4194304, Buffer.from("%%EOF")), 4194309);
        for (let i = 0; i < 2; i++)
          assert.ok(
            (await app.inject({ method: "POST", url: url + "/finish" })).json()
              .done,
          );
        const detail = (await app.inject("/api/songs/" + offlineId)).json();
        assert.equal(
          detail.arrangements.find((a: { id: string }) => a.id === extraId)
            .resources.length,
          1,
        );
        assert.equal(detail.folderId, folderId);
        assert.deepEqual(
          detail.arrangements.map((a: { id: string }) => a.id).sort(),
          [offlineDefaultId, extraId].sort(),
        );
      } finally {
        await c.db
          .delete(fileTransfers)
          .where(eq(fileTransfers.id, transferId));
        await c.db.delete(resources).where(eq(resources.id, transferId));
        await c.db
          .delete(arrangements)
          .where(eq(arrangements.songId, offlineId));
        await c.db.delete(songs).where(eq(songs.id, offlineId));
      }
      const charts = await app.inject("/api/songs/charts?includeFolders=true");
      assert.equal(charts.statusCode, 200);
      assert.ok(
        charts
          .json()
          .folders.some((folder: { id: string }) => folder.id === folderId),
      );
      const chartSong = charts
        .json()
        .songs.find((row: { id: string }) => row.id === songId);
      assert.equal(chartSong?.folderId, folderId);
      assert.ok(
        chartSong?.arrangements.some(
          (entry: { id: string }) => entry.id === aid,
        ),
      );
      assert.equal(
        (await app.inject("/api/songs/" + songId)).json().folderName,
        "Sunday songs",
      );

      assert.equal(
        (
          await app.inject({
            method: "PUT",
            url: `/api/arrangements/${aid}`,
            payload: {
              name: "Acoustic",
              musicalKey: "D",
              bpm: 72,
              chart: "[D]Amazing grace",
            },
          })
        ).statusCode,
        200,
      );
      async function upload(
        kind: string,
        mime: string,
        content: string,
        key?: string,
      ) {
        return app.inject({
          method: "POST",
          url: `/api/arrangements/${aid}/resources?${new URLSearchParams({ kind, ...(key ? { key } : {}) })}`,
          headers: {
            "content-type": "multipart/form-data; boundary=church-test",
          },
          payload: Buffer.from(
            `--church-test\r\nContent-Disposition: form-data; name="file"; filename="resource.${kind === "pdf" ? "pdf" : "wav"}"\r\nContent-Type: ${mime}\r\n\r\n${content}\r\n--church-test--\r\n`,
          ),
        });
      }
      assert.equal(
        (await upload("pdf", "application/pdf", "not a pdf")).statusCode,
        400,
      );
      const practice = await upload(
        "practice",
        "audio/mpeg",
        "test practice mix",
      );
      assert.equal(practice.statusCode, 201);
      assert.equal(practice.json().kind, "practice");
      assert.equal(practice.json().musicalKey, "D");

      assert.equal(
        (await app.inject(`/api/resources/${practice.json().id}`)).body,
        "test practice mix",
      );
      const timingUrl = `/api/arrangements/${aid}/slide-timings/D/${practice.json().id}`;
      const markers = [{ ms: 2600, line: 0, text: "Amazing grace" }];
      const saveTimings = (revision: number) =>
        app.inject({
          method: "PUT",
          url: timingUrl,
          payload: { revision, markers },
        });
      assert.equal((await app.inject(timingUrl)).json().revision, 0);
      const saved = await saveTimings(0);
      assert.equal(saved.statusCode, 200, saved.body);
      assert.deepEqual((await app.inject(timingUrl)).json(), {
        revision: 1,
        markers,
      });
      assert.equal((await saveTimings(0)).statusCode, 409);
      assert.equal(
        (await app.inject(timingUrl.replace("/D/", "/C/"))).statusCode,
        404,
      );
      const resourceUrl = `/api/resources/${practice.json().id}`;
      for (const [range, expected] of [
        ["bytes=0-3", "test"],
        ["bytes=5-", "practice mix"],
        ["bytes=-3", "mix"],
      ]) {
        const part = await app.inject({ url: resourceUrl, headers: { range } });
        assert.equal(part.statusCode, 206);
        assert.equal(part.body, expected);
        assert.equal(part.headers["accept-ranges"], "bytes");
        assert.equal(Number(part.headers["content-length"]), expected.length);
      }
      for (const range of [
        "bytes=100-200",
        "bytes=5-3",
        "bytes=0-1,3-4",
        "bytes=-0",
      ]) {
        const invalid = await app.inject({
          url: resourceUrl,
          headers: { range },
        });
        assert.equal(invalid.statusCode, 416);
        assert.equal(invalid.headers["content-range"], "bytes */17");
      }
      const pdf = "%PDF-1.4\n%%EOF";
      assert.equal(
        (await upload("pdf", "application/pdf", pdf, "H")).statusCode,
        400,
      );
      const uploaded = await upload("pdf", "application/pdf", pdf, "C#");
      assert.equal(uploaded.statusCode, 201);
      assert.equal(uploaded.json().musicalKey, "C#");
      await c.db.insert(arrangementArtwork).values({
        arrangementId: aid,
        version: "fixture-artwork-version",
        image: await profilePhoto(png, true),
      });
      const catalog = await app.inject("/api/songs/charts");
      assert.equal(catalog.statusCode, 200);
      const listed = catalog
        .json()
        .find(({ id }: { id: string }) => id === songId);
      assert.deepEqual(listed.arrangements, [
        {
          id: aid,
          name: "Acoustic",
          albumArtVersion: "fixture-artwork-version",
          chart: true,
          pdfs: [
            { id: uploaded.json().id, name: "resource.pdf", musicalKey: "C#" },
          ],
        },
        {
          id: created.json().arrangements[0].id,
          name: "Default",
          chart: false,
          pdfs: [],
        },
      ]);

      assert.equal(
        (await upload("stem", "audio/wav", "RIFFtestWAVE")).statusCode,
        201,
      );
      assert.equal(
        (await upload("stem", "audio/mpeg", "test recording")).statusCode,
        201,
      );
      const stemUrl = `/api/arrangements/${aid}/slide-timings/D/multitrack`;
      assert.deepEqual((await app.inject(stemUrl)).json(), {
        revision: 0,
        markers: [],
      });
      const putStem = (ms: number[], text = "Amazing grace") =>
        app.inject({
          method: "PUT",
          url: stemUrl,
          payload: {
            revision: 0,
            markers: ms.map((ms) => ({ line: 0, text, ms })),
          },
        });
      assert.equal((await putStem([100, 50])).statusCode, 400);
      assert.equal((await putStem([100, 100])).statusCode, 400);
      assert.equal((await putStem([100], "Outdated lyrics")).statusCode, 409);
      assert.equal((await putStem([700, 4000])).statusCode, 200);
      assert.deepEqual((await app.inject(timingUrl)).json(), {
        revision: 1,
        markers,
      });
      // A valid WAV fills an unknown arrangement length, then preserves a manual edit.
      const wav = Buffer.alloc(44 + 16000);
      wav.write("RIFF", 0);
      wav.writeUInt32LE(wav.length - 8, 4);
      wav.write("WAVEfmt ", 8);
      wav.writeUInt32LE(16, 16);
      wav.writeUInt16LE(1, 20);
      wav.writeUInt16LE(1, 22);
      wav.writeUInt32LE(8000, 24);
      wav.writeUInt32LE(16000, 28);
      wav.writeUInt16LE(2, 32);
      wav.writeUInt16LE(16, 34);
      wav.write("data", 36);
      wav.writeUInt32LE(16000, 40);
      const uploadWav = () =>
        app.inject({
          method: "POST",
          url: `/api/arrangements/${aid}/resources?kind=practice`,
          headers: {
            "content-type": "multipart/form-data; boundary=length-test",
          },
          payload: Buffer.concat([
            Buffer.from(
              '--length-test\r\nContent-Disposition: form-data; name="file"; filename="test.wav"\r\nContent-Type: audio/wav\r\n\r\n',
            ),
            wav,
            Buffer.from("\r\n--length-test--\r\n"),
          ]),
        });
      const defaultArrangementId = created.json().arrangements[0].id;
      assert.equal((await uploadWav()).statusCode, 201);
      assert.equal(
        (await app.inject(`/api/songs/${songId}`))
          .json()
          .arrangements.find((a: { id: string }) => a.id === aid)
          .durationSeconds,
        1,
      );
      assert.equal(
        (
          await app.inject({
            method: "PUT",
            url: `/api/arrangements/${aid}`,
            payload: {
              name: "Acoustic",
              musicalKey: "E",
              chart: "[E]Amazing grace",
              durationSeconds: 245,
            },
          })
        ).statusCode,
        200,
      );
      assert.equal((await uploadWav()).statusCode, 201);
      assert.equal(
        (await app.inject(`/api/songs/${songId}`))
          .json()
          .arrangements.find((a: { id: string }) => a.id === aid)
          .durationSeconds,
        245,
      );
      const lengths = (await app.inject(`/api/songs/${songId}`)).json();
      assert.equal(Object.hasOwn(lengths, "durationSeconds"), false);
      assert.equal(
        lengths.arrangements.find(
          (a: { id: string }) => a.id === defaultArrangementId,
        ).durationSeconds,
        null,
      );
      await app.close();
      app = await buildApp(c.db, dir);
      const detail = (await app.inject(`/api/songs/${songId}`)).json();
      assert.equal(detail.arrangements[0].musicalKey, "E");
      assert.equal(detail.arrangements[0].chart, "[E]Amazing grace");
      assert.equal(
        detail.arrangements[0].resources.find(
          (r: { id: string }) => r.id === practice.json().id,
        ).musicalKey,
        "D",
      );
      assert.equal(
        detail.arrangements[0].resources.find(
          (r: { id: string }) => r.id === uploaded.json().id,
        ).musicalKey,
        "C#",
      );
      assert.ok(
        detail.arrangements[0].resources.every(
          (resource: object) => !Object.hasOwn(resource, "source"),
        ),
      );
      assert.equal(detail.arrangements[0].resources.length, 6);
      const download = await app.inject(`/api/resources/${uploaded.json().id}`);
      assert.equal(download.statusCode, 200);
      assert.equal(download.body, pdf);
      assert.equal(download.headers["x-content-type-options"], "nosniff");
      const rid = uploaded.json().id;
      assert.equal(
        (
          await app.inject({
            method: "PATCH",
            url: `/api/resources/${rid}`,
            payload: { name: "  New chart.pdf  " },
          })
        ).statusCode,
        200,
      );
      assert.equal(
        (
          await app.inject({
            method: "PATCH",
            url: `/api/resources/${rid}`,
            payload: { name: "  " },
          })
        ).statusCode,
        400,
      );
      assert.equal(
        (await app.inject({ method: "DELETE", url: `/api/resources/${rid}` }))
          .statusCode,
        200,
      );
      assert.equal((await app.inject(`/api/resources/${rid}`)).statusCode, 404);
      assert.equal(
        (
          await app.inject({
            method: "PATCH",
            url: `/api/resources/${rid}`,
            payload: { name: "Hidden" },
          })
        ).statusCode,
        404,
      );
      await app.close();
      app = await buildApp(c.db, dir);
      const trashed = (await app.inject(`/api/songs/${songId}`)).json()
        .arrangements[0];
      assert.equal(trashed.resources.length, 5);
      assert.equal(trashed.trashedResources[0].name, "New chart.pdf");
      assert.equal(trashed.trashedResources[0].musicalKey, "C#");
      assert.equal(
        (
          await app.inject({
            method: "POST",
            url: `/api/resources/${rid}/restore`,
          })
        ).statusCode,
        200,
      );
      const restored = await app.inject(`/api/resources/${rid}`);
      assert.equal(restored.body, pdf);
      assert.ok(
        String(restored.headers["content-disposition"]).includes(
          "New%20chart.pdf",
        ),
      );
      assert.equal(
        (await app.inject(`/api/songs/${songId}`)).json().arrangements[0]
          .trashedResources.length,
        0,
      );
      assert.equal(
        (
          await app.inject({
            method: "DELETE",
            url: "/api/resources/00000000-0000-4000-8000-000000000000",
          })
        ).statusCode,
        404,
      );
      // A transposed recording can explicitly follow another key. Editing
      // either side must update both and invalidate stale editors.
      assert.equal(
        (await upload("stem", "audio/mpeg", "E transposed", "E")).statusCode,
        201,
      );
      const eUrl = stemUrl.replace("/D/", "/E/");
      const timingSets = (await app.inject(eUrl + "?sets=1")).json();
      const group = timingSets.sets.find(
        (s: { members: { trackId: string }[] }) =>
          s.members[0].trackId === "multitrack:D",
      );
      assert.deepEqual(
        group.markers.map((m: { ms: number }) => m.ms),
        [700, 4000],
      );
      const link = { musicalKey: "D", trackId: "multitrack:D", revision: 1 };
      const write = (url: string, payload: unknown) =>
        app.inject({ url, method: "PUT", payload: payload as object });
      assert.equal(
        (await write(eUrl, { revision: 0, link: { ...link, musicalKey: "A" } }))
          .statusCode,
        409,
      );
      const linked = await write(eUrl, { revision: 0, link });
      assert.equal(linked.statusCode, 200, linked.body);
      assert.equal(
        (await app.inject(eUrl + "?sets=1")).json().shared,
        group.id,
      );
      assert.equal(
        (await write(stemUrl, { revision: 1, markers })).statusCode,
        409,
      );
      assert.equal(
        (await write(eUrl, { revision: 1, markers })).statusCode,
        200,
      );
      assert.deepEqual((await app.inject(stemUrl)).json(), {
        revision: 3,
        markers,
      });
      const updated = [{ ...markers[0], ms: 1800 }];
      assert.equal(
        (await write(stemUrl, { revision: 3, markers: updated })).statusCode,
        200,
      );
      assert.deepEqual((await app.inject(eUrl)).json(), {
        revision: 3,
        markers: updated,
      });
      assert.equal(
        (
          await write(eUrl, {
            revision: 3,
            independent: true,
            markers: updated,
          })
        ).statusCode,
        200,
      );
      assert.equal(
        (await write(stemUrl, { revision: 5, markers })).statusCode,
        200,
      );
      assert.deepEqual((await app.inject(eUrl)).json(), {
        revision: 4,
        markers: updated,
      });
      assert.equal((await app.inject(eUrl + "?sets=1")).json().shared, "");
      assert.deepEqual((await app.inject(timingUrl)).json(), {
        revision: 1,
        markers,
      });
      // Chart saves reconcile every recording, including linked keys.
      const chartEdit = (chart: string) =>
        write("/api/arrangements/" + aid, {
          name: "Acoustic",
          musicalKey: "E",
          chart,
          durationSeconds: 245,
        });
      const relink = await write(eUrl, {
        revision: 4,
        link: { ...link, revision: 6 },
      });
      assert.equal(relink.statusCode, 200, relink.body);
      const corrected = await chartEdit("[E]Amazing Grace!");
      assert.equal(corrected.statusCode, 200, corrected.body);
      for (const url of [eUrl, stemUrl, timingUrl]) {
        assert.deepEqual((await app.inject(url)).json().markers, [
          { ...markers[0], text: "Amazing Grace!" },
        ]);
      }
      assert.equal(
        (await write(stemUrl, { revision: 7, markers })).statusCode,
        409,
      );
      assert.equal(
        (await chartEdit("New intro\nAmazing Grace!")).statusCode,
        200,
      );
      for (const url of [eUrl, stemUrl, timingUrl]) {
        assert.deepEqual((await app.inject(url)).json().markers, [
          { ...markers[0], line: 1, text: "Amazing Grace!" },
        ]);
      }
      assert.equal((await chartEdit("New intro")).statusCode, 200);
      const review = (await app.inject(eUrl)).json();
      assert.deepEqual(review.markers, [
        { ...markers[0], line: -1, text: "Amazing Grace!" },
      ]);
      const repaired = [{ ...markers[0], text: "New intro" }];
      assert.equal(
        (await write(eUrl, { revision: review.revision, markers: repaired }))
          .statusCode,
        200,
      );
      assert.deepEqual((await app.inject(stemUrl)).json().markers, repaired);
      const defaultId = created.json().arrangements[0].id;
      await c.db
        .update(arrangements)
        .set({ durationSeconds: 180 })
        .where(eq(arrangements.id, aid));
      await c.db
        .update(arrangements)
        .set({ durationSeconds: 215 })
        .where(eq(arrangements.id, defaultId));
      const [theme] = await c.db
        .insert(slideThemes)
        .values({
          name: "Library history fixture " + songId,
          style: {},
          updatedBy: "test",
        })
        .returning({ id: slideThemes.id });
      themeId = theme.id;
      const typeName = "Library service type fixture " + songId;
      const [type] = await c.db
        .insert(serviceTypes)
        .values({
          name: typeName,
          defaultThemeId: theme.id,
        })
        .returning({ id: serviceTypes.id });
      serviceTypeId = type.id;
      const scheduled = await c.db
        .insert(services)
        .values([
          {
            title: "Library history fixture",
            serviceDate: "2020-01-07",
            startTime: "10:00",
            archivedAt: new Date(),
            serviceTypeId,
          },
          { title: "Library upcoming fixture", serviceDate: "2099-01-07" },
        ])
        .returning({ id: services.id });
      serviceIds.push(...scheduled.map(({ id }) => id));
      await c.db.insert(serviceItems).values([
        {
          serviceId: serviceIds[0],
          kind: "song",
          position: 0,
          arrangementId: aid,
          scheduledKey: "Bb",
        },
        {
          serviceId: serviceIds[0],
          kind: "song",
          position: 1,
          arrangementId: defaultId,
        },
        {
          serviceId: serviceIds[1],
          kind: "song",
          position: 0,
          arrangementId: defaultId,
        },
      ]);
      const response = await app.inject("/api/songs?summary=true");
      assert.equal(response.statusCode, 200, response.body);
      const summary = response
        .json()
        .find(({ id }: { id: string }) => id === songId);
      assert.equal(summary.shortestSeconds, 180);
      assert.equal(summary.longestSeconds, 215);
      assert.equal(summary.hasPdf, true);
      assert.equal(summary.hasTracks, true);
      assert.equal(summary.lastScheduled, "2020-01-07");
      assert.equal(summary.lastScheduledServiceId, serviceIds[0]);
      assert.equal(summary.timesScheduled, 2);

      const extraServices = await c.db
        .insert(services)
        .values([
          ...Array.from({ length: 9 }, (_, i) => ({
            title: "Earlier fixture",
            serviceDate: i === 8 ? "2020-01-07" : "2019-01-0" + (i + 1),
            startTime: "08:00",
          })),
          {
            title: "Library template fixture",
            isTemplate: true,
            serviceTypeId,
          },
        ])
        .returning({ id: services.id });
      serviceIds.push(...extraServices.map(({ id }) => id));
      await c.db.insert(serviceItems).values(
        extraServices.map(({ id }) => ({
          serviceId: id,
          kind: "song",
          position: 0,
          arrangementId: defaultId,
        })),
      );
      const historyPath = "/api/songs/" + songId + "/scheduling-history";
      const first = await app.inject(historyPath);
      assert.equal(first.statusCode, 200, first.body);
      const history = first.json<SongSchedulingHistory>();
      assert.equal(history.entries.length, 10);
      assert.equal(history.hasMore, true);
      const [archived, repeat] = history.entries;
      assert.equal(archived.date, "2020-01-07");
      assert.equal(archived.serviceId, serviceIds[0]);
      assert.equal(history.entries[2].serviceId, extraServices[8].id);
      const updatedSummary = (await app.inject("/api/songs?summary=true"))
        .json()
        .find(({ id }: { id: string }) => id === songId);
      assert.equal(updatedSummary.lastScheduledServiceId, archived.serviceId);
      assert.equal(archived.serviceName, "Library history fixture");
      assert.equal(archived.serviceType, typeName);
      assert.equal(archived.arrangement, detail.arrangements[0].name);
      assert.equal(archived.key, "Bb");
      assert.equal(repeat.serviceName, archived.serviceName);
      assert.equal(repeat.arrangement, "Default");
      assert.equal(repeat.key, "G");
      const second = await app.inject(historyPath + "?page=2");
      assert.equal(second.statusCode, 200, second.body);
      const older = second.json<SongSchedulingHistory>();
      assert.equal(older.hasMore, false);
      assert.deepEqual(
        older.entries.map(({ date }) => date),
        ["2019-01-01"],
      );
      assert.equal(older.entries[0].serviceType, null);
      assert.equal((await app.inject(historyPath + "?page=0")).statusCode, 400);
      const list = (await app.inject("/api/songs")).json();
      assert.ok(list.some((s: { id: string }) => s.id === songId));
    } finally {
      await app.close();
      if (serviceIds.length)
        await c.db.delete(services).where(inArray(services.id, serviceIds));
      if (serviceTypeId)
        await c.db
          .delete(serviceTypes)
          .where(eq(serviceTypes.id, serviceTypeId));
      if (themeId)
        await c.db.delete(slideThemes).where(eq(slideThemes.id, themeId));
      if (songId) await c.db.delete(songs).where(eq(songs.id, songId));
      if (folderId)
        await c.db.delete(songFolders).where(eq(songFolders.id, folderId));
      await c.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
);

test(
  "PDF import saves the original with the reviewed chart and is safe to retry",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    const c = connect(process.env.TEST_DATABASE_URL!);
    const dir = await mkdtemp(join(tmpdir(), "church-pdf-import-"));
    const app = await buildApp(c.db, dir);
    const createdSongs: string[] = [];
    const importId = randomUUID();
    const original = "%PDF-1.4\n%%EOF\n";
    const arrangement = {
      name: "Default",
      musicalKey: "Bb",
      chart: "[Coro]\n[Bb]Sample lyrics",
    };
    const importPdf = (metadata: object, contents = original) => {
      const form = new FormData();
      form.set("metadata", JSON.stringify(metadata));
      form.set(
        "file",
        new Blob([contents], { type: "application/pdf" }),
        "chart.pdf",
      );
      const request = new Request("http://localhost/api/songs/import-pdf", {
        method: "POST",
        body: form,
      });
      return request.arrayBuffer().then((body) =>
        app.inject({
          method: "POST",
          url: "/api/songs/import-pdf",
          headers: Object.fromEntries(request.headers),
          payload: Buffer.from(body),
        }),
      );
    };
    try {
      const newSong = {
        song: { title: "Imported integration song" },
        arrangement,
      };
      const invalid = await importPdf({ ...newSong, importId }, "not a PDF");
      assert.equal(invalid.statusCode, 400, invalid.body);
      const created = await importPdf({ ...newSong, importId });
      assert.equal(created.statusCode, 201, created.body);
      const { songId, arrangementId } = created.json();
      createdSongs.push(songId);
      const retry = await importPdf({ ...newSong, importId });
      assert.equal(retry.statusCode, 200, retry.body);
      assert.deepEqual(retry.json(), { songId, arrangementId });
      const attached = await importPdf({
        songId,
        arrangement: { ...arrangement, name: "Acoustic" },
        importId: randomUUID(),
      });
      assert.equal(attached.statusCode, 201, attached.body);
      assert.equal(attached.json().songId, songId);
      const song = (await app.inject(`/api/songs/${songId}`)).json();
      assert.equal(song.arrangements.length, 2);
      const saved = song.arrangements.find(
        (entry: { id: string }) => entry.id === arrangementId,
      );
      assert.equal(saved.chart, arrangement.chart);
      assert.equal(saved.resources[0].id, importId);
      assert.equal(saved.resources[0].kind, "pdf");
      assert.equal(saved.resources[0].musicalKey, "Bb");
      const resource = await app.inject(`/api/resources/${importId}`);
      assert.equal(resource.statusCode, 200, resource.body);
      assert.equal(resource.body, original);
    } finally {
      await app.close();
      if (createdSongs.length)
        await c.db.delete(songs).where(inArray(songs.id, createdSongs));
      await c.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
