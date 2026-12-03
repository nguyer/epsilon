import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import {
  connect,
  mediaAssets,
  mediaFolders,
  resources,
  songs,
  services,
  slideRecords,
  slideOperators,
} from "@church/database";
import { defaultStyle } from "@church/slides-model";
import { buildApp } from "./auth-fixture.js";
import { mediaType } from "../src/modules/media.js";
const wav = Buffer.from(
  "524946462600000057415645666d74201000000001000100401f0000803e00000200100064617461020000000000",
  "hex",
);
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVZkAAAAASUVORK5CYII=",
  "base64",
);
function multipart(data: Buffer, name = "photo.png") {
  const boundary = "media-test-boundary";
  return {
    payload: Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
      ),
      data,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
  };
}
test("projection uploads identify supported file signatures and reject unsupported files", () => {
  assert.equal(mediaType(png)?.mime, "image/png");
  assert.deepEqual(mediaType(Buffer.from("%PDF-1.7\n")), {
    kind: "pdf",
    mime: "application/pdf",
  });
  assert.deepEqual(
    mediaType(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>")),
    { kind: "image", mime: "image/svg+xml" },
  );
  assert.equal(mediaType(Buffer.from("RIFF0000WAVEaudio")), null);
  assert.deepEqual(mediaType(wav), { kind: "audio", mime: "audio/wav" });
  assert.deepEqual(mediaType(Buffer.from("ID3")), {
    kind: "audio",
    mime: "audio/mpeg",
  });
  assert.deepEqual(mediaType(Buffer.from("0000ftypM4A ")), {
    kind: "audio",
    mime: "audio/mp4",
  });
  assert.equal(mediaType(Buffer.from("garbage")), null);
});
test(
  "shared media folders, authenticated uploads, range reads and immutable slide media snapshots",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.NODE_ENV = "test";
    const c = connect(process.env.TEST_DATABASE_URL!),
      dir = await mkdtemp(join(tmpdir(), "media-test-"));
    let app = await buildApp(c.db, dir);
    const name = "media-" + randomUUID().slice(0, 8),
      folderIds: string[] = [],
      assetIds: string[] = [],
      recordKeys: string[] = [];
    let serviceId = "",
      songId = "",
      token = "";
    const auth = () => ({ authorization: `Bearer ${token}` });
    async function call(method: any, url: string, payload?: unknown) {
      const res = await app.inject({
        method,
        url,
        payload: payload as any,
        headers: auth(),
      });
      assert.ok(res.statusCode < 400, res.body);
      return res.json();
    }
    try {
      assert.equal((await app.inject({ url: "/api/media" })).statusCode, 401);
      token = (
        await call("POST", "/api/slides/auth/register", {
          name,
          password: "temporary-media-test",
        })
      ).token;
      const root = await call("POST", "/api/media/folders", { name });
      folderIds.push(root.id);
      const child = await call("POST", "/api/media/folders", {
        name: "Backgrounds",
        parentId: root.id,
      });
      folderIds.push(child.id);
      assert.equal(
        (
          await app.inject({
            method: "POST",
            url: "/api/media/folders",
            headers: auth(),
            payload: { name: "backgrounds", parentId: root.id },
          })
        ).statusCode,
        409,
      );
      assert.equal(
        (
          await app.inject({
            method: "POST",
            url: "/api/media/folders",
            headers: auth(),
            payload: { name: "../escape" },
          })
        ).statusCode,
        400,
      );
      assert.equal(
        (
          await app.inject({
            url: `/api/media?folderId=${randomUUID()}`,
            headers: auth(),
          })
        ).statusCode,
        404,
      );
      const form = multipart(png);
      assert.equal(
        (
          await app.inject({
            method: "POST",
            url: "/api/media/assets",
            ...form,
          })
        ).statusCode,
        401,
      );
      const uploaded = await app.inject({
        method: "POST",
        url: `/api/media/assets?folderId=${child.id}`,
        ...form,
        headers: { ...form.headers, ...auth() },
      });
      assert.equal(uploaded.statusCode, 201, uploaded.body);
      const asset = uploaded.json();
      assetIds.push(asset.id);
      assert.equal(asset.kind, "image");
      assert.equal(asset.mime, "image/png");
      const svg = Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" onload="bad()"><rect width="40" height="40" fill="white" fill-opacity="0.5"/><script>bad()</script></svg>',
      );
      const svgForm = multipart(svg, "overlay.svg");
      const svgUpload = await app.inject({
        method: "POST",
        url: `/api/media/assets?folderId=${child.id}`,
        ...svgForm,
        headers: { ...svgForm.headers, ...auth() },
      });
      assert.equal(svgUpload.statusCode, 201, svgUpload.body);
      const svgAsset = svgUpload.json();
      assetIds.push(svgAsset.id);
      assert.equal(svgAsset.mime, "image/svg+xml");
      const svgContent = await app.inject(
        `/api/media/assets/${svgAsset.id}/content`,
      );
      assert.equal(svgContent.statusCode, 200);
      assert.ok(svgContent.body.includes('fill-opacity="0.5"'));
      assert.ok(!svgContent.body.includes("onload"));
      assert.ok(!svgContent.body.includes("<script"));
      assert.ok(
        String(svgContent.headers["content-security-policy"]).includes(
          "sandbox",
        ),
      );
      assert.equal(
        Number(svgContent.headers["content-length"]),
        svgAsset.bytes,
      );
      const mp4 = Buffer.concat([
          Buffer.from([0, 0, 0, 24]),
          Buffer.from("ftypisom"),
          Buffer.alloc(12),
        ]),
        videoForm = multipart(mp4, "loop.mp4");
      const videoRes = await app.inject({
        method: "POST",
        url: `/api/media/assets?folderId=${child.id}`,
        ...videoForm,
        headers: { ...videoForm.headers, ...auth() },
      });
      assert.equal(videoRes.statusCode, 201, videoRes.body);
      const video = videoRes.json();
      assetIds.push(video.id);
      const pdfForm = multipart(Buffer.from("%PDF-1.7\n"), "slides.pdf");
      const pdfRes = await app.inject({
        method: "POST",
        url: `/api/media/assets?folderId=${child.id}`,
        ...pdfForm,
        headers: { ...pdfForm.headers, ...auth() },
      });
      assert.equal(pdfRes.statusCode, 201, pdfRes.body);
      const pdf = pdfRes.json();
      assetIds.push(pdf.id);
      assert.equal(pdf.kind, "pdf");
      const pdfContent = await app.inject(
        `/api/media/assets/${pdf.id}/content`,
      );
      assert.equal(pdfContent.headers["content-type"], "application/pdf");
      assert.equal(pdfContent.headers["content-disposition"], "attachment");
      for (const [kind, includesPdf] of [
        ["all", true],
        ["visual", false],
      ] as const) {
        const result = await call(
          "GET",
          `/api/media?folderId=${child.id}&kind=${kind}`,
        );
        assert.equal(
          result.assets.some((asset: { id: string }) => asset.id === pdf.id),
          includesPdf,
        );
      }
      const bad = multipart(Buffer.from("<svg><broken></svg>"), "bad.png");
      assert.equal(
        (
          await app.inject({
            method: "POST",
            url: "/api/media/assets",
            ...bad,
            headers: { ...bad.headers, ...auth() },
          })
        ).statusCode,
        415,
      );
      assert.equal(
        (await readdir(join(dir, "projection"))).length,
        4,
        "Failed uploads leave no orphaned file",
      );
      const listing = await call(
        "GET",
        `/api/media?folderId=${child.id}&kind=image`,
      );
      assert.deepEqual(
        listing.breadcrumbs.map((f: any) => f.name),
        [name, "Backgrounds"],
      );
      assert.deepEqual(
        listing.assets.map((a: any) => a.id).sort(),
        [asset.id, svgAsset.id].sort(),
      );
      assert.equal(
        (await call("GET", `/api/media?folderId=${root.id}`)).folders[0].id,
        child.id,
      );
      const content = await app.inject({
        url: `/api/media/assets/${video.id}/content`,
        headers: { range: "bytes=4-11" },
      });
      assert.equal(content.statusCode, 206);
      assert.equal(
        content.headers["content-range"],
        `bytes 4-11/${mp4.length}`,
      );
      assert.equal(content.rawPayload.toString(), "ftypisom");
      assert.equal(
        (
          await app.inject({
            url: `/api/media/assets/${video.id}/content`,
            headers: { range: "bytes=999-" },
          })
        ).statusCode,
        416,
      );
      assert.equal(
        (
          await app.inject({
            method: "HEAD",
            url: `/api/media/assets/${asset.id}/content`,
          })
        ).headers["content-length"],
        String(png.length),
      );
      assert.deepEqual(
        (await app.inject({ url: `/api/media/assets/${asset.id}/content` }))
          .rawPayload,
        png,
      );
      const audioForm = multipart(wav, "welcome.wav");
      const audioUpload = await app.inject({
        method: "POST",
        url: `/api/media/assets?folderId=${child.id}`,
        ...audioForm,
        headers: { ...audioForm.headers, ...auth() },
      });
      assert.equal(audioUpload.statusCode, 201, audioUpload.body);
      const audioAsset = audioUpload.json();
      assetIds.push(audioAsset.id);
      const audio = { source: "media", id: audioAsset.id };
      assert.equal(audioAsset.kind, "audio");
      for (const [kind, expected] of [
        ["audio", true],
        ["slides", false],
        ["visual", false],
        ["all", true],
      ] as const) {
        const result = await call(
          "GET",
          `/api/media?folderId=${child.id}&kind=${kind}`,
        );
        assert.equal(
          result.assets.some((a: { id: string }) => a.id === audio.id),
          expected,
        );
      }
      const audioContent = `/api/media/assets/${audio.id}/content`;
      assert.equal((await app.inject({ url: audioContent })).statusCode, 401);
      const audioRead = await app.inject({
        url: audioContent,
        headers: { ...auth(), range: "bytes=0-11" },
      });
      assert.equal(audioRead.statusCode, 206);
      assert.deepEqual(audioRead.rawPayload, wav.subarray(0, 12));
      let plan = await call("POST", "/api/services", {
        title: name,
        serviceDate: "2026-11-22",
      });
      serviceId = plan.id;
      plan = await call("POST", `/api/services/${serviceId}/items`, {
        revision: plan.revision,
        item: { kind: "other", title: "Media" },
      });
      const itemId = plan.items[0].id,
        slideId = randomUUID();
      recordKeys.push(`item:${itemId}`, `live:${serviceId}`);
      const path = `/api/slides/services/${serviceId}`,
        backgroundMedia = { id: video.id, kind: "video" },
        media = { id: asset.id, kind: "image" };
      const pdfPages = [1, 2].map((page) => ({
        id: randomUUID(),
        text: "",
        media: { id: pdf.id, kind: "pdf", page },
      }));
      await call("PUT", `${path}/items/${itemId}`, {
        revision: 0,
        sourceHash: "",
        data: {
          style: { ...defaultStyle, backgroundMedia },
          audio,
          slides: [{ id: slideId, text: "", media }, ...pdfPages],
        },
      });
      let room = await call("GET", path);
      assert.deepEqual(room.items[0].slides[0].media, media);
      assert.deepEqual(room.items[0].audio, audio);
      await call("PATCH", `/api/media/assets/${audio.id}`, {
        name: "New welcome.wav",
      });
      assert.equal(
        (await call("GET", `/api/media/assets/${audio.id}/audio`)).name,
        "New welcome.wav",
      );
      assert.deepEqual(
        room.items[0].slides
          .slice(1)
          .map((slide: { media: unknown }) => slide.media),
        pdfPages.map((slide) => slide.media),
      );
      await call("PUT", `${path}/live`, {
        revision: 0,
        itemId,
        slideId,
        itemRevision: 1,
        sourceHash: room.items[0].sourceHash,
      });
      const live = await call("GET", `/api/slides/output/${serviceId}`);
      assert.deepEqual(live.output.media, media);
      assert.equal(live.output.audio, undefined);
      assert.deepEqual(live.output.style.backgroundMedia, backgroundMedia);
      await call("PUT", `${path}/live`, { revision: 1, blank: true });
      assert.deepEqual(
        (await call("GET", `/api/slides/output/${serviceId}`)).output.media,
        media,
      );
      await call("PUT", `${path}/items/${itemId}`, {
        revision: 1,
        sourceHash: "",
        data: {
          style: defaultStyle,
          slides: [{ id: slideId, text: "Later text" }],
        },
      });
      assert.deepEqual(
        (await call("GET", `/api/slides/output/${serviceId}`)).output.media,
        media,
        "Editing does not rewrite live snapshot",
      );
      assert.equal((await call("GET", path)).items[0].audio, undefined);
      const invalidAudio = await app.inject({
        method: "PUT",
        url: `${path}/items/${itemId}`,
        headers: auth(),
        payload: {
          revision: 2,
          sourceHash: "",
          data: {
            style: defaultStyle,
            slides: [],
            audio: { source: "media", id: asset.id },
          },
        },
      });
      assert.equal(invalidAudio.statusCode, 400);
      const invalid = await app.inject({
        method: "PUT",
        url: `${path}/items/${itemId}`,
        headers: auth(),
        payload: {
          revision: 2,
          sourceHash: "",
          data: {
            style: defaultStyle,
            slides: [
              {
                id: slideId,
                text: "",
                media: { id: randomUUID(), kind: "image" },
              },
            ],
          },
        },
      });
      assert.equal(invalid.statusCode, 400);
      const song = await call("POST", "/api/songs", { title: name });
      songId = song.id;
      const arrangementId = song.arrangements[0].id;
      await c.db.insert(resources).values({
        arrangementId,
        kind: "stem",
        musicalKey: "F",
        name: "Click.wav",
        storageKey: `${name}-stem`,
        mime: "audio/wav",
        bytes: wav.length,
      });
      const fromSongs = {
        source: "songs",
        songId,
        arrangementId,
        trackId: "multitrack:F",
      };
      await call("PUT", `${path}/items/${itemId}`, {
        revision: 2,
        sourceHash: "",
        data: {
          style: defaultStyle,
          slides: [{ id: slideId, text: "Start audio" }],
          audio: fromSongs,
        },
      });
      assert.deepEqual((await call("GET", path)).items[0].audio, fromSongs);
      const wrongKey = await app.inject({
        method: "PUT",
        url: `${path}/items/${itemId}`,
        headers: auth(),
        payload: {
          revision: 3,
          sourceHash: "",
          data: {
            style: defaultStyle,
            slides: [],
            audio: { ...fromSongs, trackId: "multitrack:G" },
          },
        },
      });
      assert.equal(wrongKey.statusCode, 400);
      const audioActionsPath = path + "/items/" + itemId + "/audio-actions";
      const actions = {
        playlist: [audio, fromSongs],
        startSlideId: slideId,
        fadeSeconds: 1.5,
      };
      recordKeys.push("audio:" + itemId);
      const savedActions = await call("PUT", audioActionsPath, {
        revision: 0,
        data: actions,
      });
      assert.equal(savedActions.revision, 1);
      const cueRoom = await call("GET", path);
      assert.deepEqual(cueRoom.items[0].audioActions, actions);
      assert.equal(cueRoom.items[0].record.revision, 3);
      assert.equal(
        (
          await app.inject({
            method: "PUT",
            url: audioActionsPath,
            headers: auth(),
            payload: {
              revision: 1,
              data: { ...actions, stopSlideId: randomUUID() },
            },
          })
        ).statusCode,
        409,
      );
      const duplicate = await call(
        "POST",
        path + "/plan-items/" + itemId + "/duplicate",
        { revision: cueRoom.service.revision },
      );
      const copied = duplicate.items.find(
        (row: { id: string }) => row.id !== itemId,
      );
      recordKeys.push("item:" + copied.id, "audio:" + copied.id);
      assert.deepEqual(copied.audioActions, actions);
      await app.close();
      app = await buildApp(c.db, dir);
      assert.deepEqual(
        (await call("GET", path)).items[0].audioActions,
        actions,
      );
      assert.deepEqual(
        (await call("GET", `/api/slides/output/${serviceId}`)).output.media,
        media,
      );
    } finally {
      await app.close();
      if (recordKeys.length)
        await c.db
          .delete(slideRecords)
          .where(inArray(slideRecords.key, recordKeys));
      if (serviceId)
        await c.db.delete(services).where(eq(services.id, serviceId));
      if (songId) await c.db.delete(songs).where(eq(songs.id, songId));
      if (assetIds.length)
        await c.db.delete(mediaAssets).where(inArray(mediaAssets.id, assetIds));
      for (const id of folderIds.reverse())
        await c.db.delete(mediaFolders).where(eq(mediaFolders.id, id));
      await c.db.delete(slideOperators).where(eq(slideOperators.name, name));
      await c.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
