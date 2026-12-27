import { test } from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { arrangementInput, songInput } from "@church/music-model";
import {
  enqueue,
  transfers,
  syncTransfers,
  cancelTransfer,
  localBytes,
  retryTransfer,
  withTransfers,
} from "../src/offline/transfers";
import { createLibrarySong } from "../src/offline/songs";
import { audioCache } from "../src/audio/range-cache";
import { serviceAudioSaved } from "../src/musician/offline-status";
const song = {
  id: "s",
  ...songInput.parse({ title: "Song" }),
  arrangements: [
    {
      id: "a",
      songId: "s",
      ...arrangementInput.parse({ name: "Band", musicalKey: "G" }),
      resources: [],
      trashedResources: [],
    },
  ],
};
const signal = new AbortController().signal;
const size = 4 * 1024 * 1024;
test("pending audio supports offline reads across chunks and resumes at the server offset after a lost response", async (t) => {
  const user = "audio";
  const data = new Uint8Array(size + 3);
  data.set([1, 2, 3, 4], size - 1);
  const task = await enqueue(
    user,
    song,
    "a",
    "G",
    "stem",
    new File([data], "BGVS.wav"),
  );
  assert.equal((await transfers("other")).length, 0);
  const parts = withTransfers(song, await transfers(user)).arrangements[0]
    .resources;
  assert.ok(parts[0].part);
  assert.equal(parts[0].id, task.id);
  assert.ok(serviceAudioSaved(parts, []));
  assert.deepEqual(
    new Uint8Array(
      await audioCache.range(
        parts[0],
        size - 1,
        size + 2,
        signal,
        "playback",
        true,
      ),
    ),
    new Uint8Array([1, 2, 3, 4]),
  );
  let offset = 0,
    finished = 0;
  const sent: number[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, o: RequestInit) => {
    if (o.method === "GET") return Response.json(song);
    if (o.method === "PUT") return Response.json({ offset, done: false });
    if (url.endsWith("/finish")) {
      finished++;
      return Response.json({ done: true, offset });
    }
    const blob = (o.body as FormData).get("file") as Blob;
    sent.push(blob.size);
    offset += blob.size;
    if (offset === size) throw new TypeError("Disconnected");
    return Response.json({ offset, done: false });
  });
  assert.equal(await syncTransfers(user, signal), true);
  assert.equal((await transfers(user)).length, 1);
  assert.equal(await syncTransfers(user, signal), false);
  assert.deepEqual(sent, [size, 3]);
  assert.equal(finished, 1);
  assert.equal((await transfers(user)).length, 0);
  await assert.rejects(localBytes(task.id, 0, 2, ""));
});
test("new song dependencies block transfers, and cancelling removes only the selected file", async (t) => {
  const user = "dependent";
  const local = await createLibrarySong(user, song, null, true);
  const id = local.arrangements[0].id;
  const pdf = await enqueue(
    user,
    local,
    id,
    "G",
    "pdf",
    new File(["%PDF-"], "chart.pdf"),
  );
  const art = await enqueue(
    user,
    local,
    id,
    "G",
    "art",
    new File(["image"], "cover.jpg", { type: "image/jpeg" }),
  );
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return Response.json({});
  });
  await syncTransfers(user, signal);
  assert.equal(calls, 0);
  const view = withTransfers(local, await transfers(user));
  assert.equal(view.arrangements[0].resources[0].id, pdf.id);
  assert.ok(view.albumArt?.[0].version.includes(art.id));
  await cancelTransfer(user, pdf);
  assert.deepEqual(
    (await transfers(user)).map((x) => x.id),
    [art.id],
  );
  await assert.rejects(localBytes(pdf.id, 0, 5, pdf.mime));
  assert.equal(
    await (await localBytes(art.id, 0, 5, art.mime)).text(),
    "image",
  );
});
test("permanent transfer errors wait for an explicit retry", async (t) => {
  const task = await enqueue(
    "failure",
    song,
    "a",
    "D",
    "practice",
    new File(["audio"], "track.mp3"),
  );
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return Response.json({ message: "Quota" }, { status: 413 });
  });
  await syncTransfers("failure", signal);
  await syncTransfers("failure", signal);
  assert.equal(calls, 1);
  assert.ok((await transfers("failure"))[0].error);
  await retryTransfer("failure", task);
  await syncTransfers("failure", signal);
  assert.equal(calls, 2);
});
