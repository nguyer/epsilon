import { test } from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import {
  createLibrarySong,
  createLibraryArrangement,
  loadSong,
  cachedSong,
  cachedSongs,
  rememberSongs,
  saveLibraryEdit,
  pendingSongs,
  syncSongs,
  loadSongs,
  discardSong,
} from "../src/offline/songs";
import { songInput, arrangementInput } from "@church/music-model";
const part = {
  id: "a",
  songId: "s",
  ...arrangementInput.parse({
    name: "Acoustic",
    musicalKey: "G",
    chart: "[G]Sing",
    stemGainDbByKey: { G: -3 },
  }),
  resources: [],
  trashedResources: [],
};
const song = {
  id: "s",
  ...songInput.parse({ title: "Opening" }),
  arrangements: [part],
  lastScheduled: null,
  lastScheduledServiceId: null,
  timesScheduled: 0,
  shortestSeconds: null,
  longestSeconds: null,
  hasPdf: false,
  hasTracks: true,
};
const signal = new AbortController().signal;
test("the bulk library includes unopened charts, isolates users, and preserves pending edits on refresh", async () => {
  const user = "offline";
  await rememberSongs(user, [song]);
  let first = await cachedSong(user, "s");
  first = await saveLibraryEdit(
    user,
    first,
    "a",
    { chart: "[G]Sing again", durationSeconds: 180 },
    true,
  );
  await saveLibraryEdit(user, first, "a", { name: "Rehearsal" }, true);
  await rememberSongs(user, [song]);
  const [row] = await loadSongs(user, true, signal);
  assert.equal(row.shortestSeconds, 180);
  assert.equal(row.arrangements[0].name, "Rehearsal");
  assert.equal(row.arrangements[0].chart, "[G]Sing again");
  assert.equal((await pendingSongs(user)).length, 1);
  assert.deepEqual(await cachedSongs("other"), []);
});
test("sync merges separate fields, reviews competing chart edits, and checks the latest server version", async (t) => {
  const user = "merge";
  await rememberSongs(user, [song]);
  const edited = await saveLibraryEdit(
    user,
    song,
    null,
    { ...songInput.parse(song), title: "Revised" },
    true,
  );
  await saveLibraryEdit(user, edited, "a", { chart: "Local" }, true);
  const remote = {
    ...song,
    author: "Other",
    arrangements: [{ ...part, chart: "Server", bpm: 130 }],
  };
  const writes: any[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (_: string, options: RequestInit) => {
      if (options.method === "GET") return Response.json(remote);
      const write = JSON.parse(String(options.body));
      writes.push(write);
      if (write.kind === "song") Object.assign(remote, write.value);
      return Response.json({ ok: true });
    },
  );
  const { reviews } = await syncSongs(user, signal);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].value.author, "Other");
  assert.equal(writes[0].value.title, "Revised");
  assert.equal(reviews.a.differences.length, 1);
  await reviews.a.apply(["local"]);
  assert.equal(writes[1].base.chart, "Server");
  assert.equal(writes[1].value.chart, "Local");
  assert.equal(writes[1].value.bpm, 130);
  assert.deepEqual(writes[1].value.stemGainDbByKey, { G: -3 });
  assert.deepEqual(await pendingSongs(user), []);
});
test("a racing write is retried and a lost response is acknowledged without a duplicate write", async (t) => {
  const user = "retry";
  await rememberSongs(user, [song]);
  const local = await saveLibraryEdit(user, song, "a", { chart: "New" }, true);
  let writes = 0;
  t.mock.method(
    globalThis,
    "fetch",
    async (_: string, options: RequestInit) => {
      if (options.method === "GET") return Response.json(writes ? local : song);
      writes++;
      return Response.json({}, { status: 409 });
    },
  );
  assert.ok((await syncSongs(user, signal)).transient);
  assert.equal((await pendingSongs(user)).length, 1);
  await syncSongs(user, signal);
  assert.equal(writes, 1);
  assert.deepEqual(await pendingSongs(user), []);
});
test("a deleted song stays recoverable until explicitly discarded", async (t) => {
  const user = "delete";
  await rememberSongs(user, [song]);
  await saveLibraryEdit(user, song, "a", { chart: "New" }, true);
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({}, { status: 404 }),
  );
  const { failed } = await syncSongs(user, signal);
  assert.equal(failed.length, 1);
  assert.equal((await cachedSong(user, "s")).arrangements[0].chart, "New");
  await discardSong(user, failed[0]);
  assert.deepEqual(await pendingSongs(user), []);
});
test("offline songs keep their folder, default chart and new arrangements across refresh and interrupted parent creation", async (t) => {
  const user = "new-library";
  const first = await createLibrarySong(
    user,
    songInput.parse({ title: "First" }),
    "folder",
    true,
  );
  const primary = first.arrangements[0];
  assert.equal(primary.musicalKey, "G");
  const renamed = await saveLibraryEdit(
    user,
    first,
    null,
    songInput.parse({ ...first, title: "Final" }),
    true,
  );
  const changed = await saveLibraryEdit(
    user,
    renamed,
    primary.id,
    { name: "Lead", chart: "[G]Lead" },
    true,
  );
  const extra = await createLibraryArrangement(
    user,
    changed,
    arrangementInput.parse({ name: "Band", musicalKey: "C" }),
    true,
  );
  await saveLibraryEdit(user, extra.song, extra.id, { chart: "[C]Band" }, true);
  await rememberSongs(user, []);
  assert.equal((await cachedSongs(user))[0].folderId, "folder");
  assert.equal(
    (await cachedSong(user, first.id)).arrangements[1].chart,
    "[C]Band",
  );
  const remote = structuredClone(first);
  const puts: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, options: RequestInit) => {
      assert.ok(path.startsWith("/api/songs/" + first.id));
      if (options.method === "GET") return Response.json(remote);
      const payload = JSON.parse(String(options.body));
      if (options.method === "PUT") {
        puts.push(payload.id ?? payload.defaultId);
        if (puts.length === 1)
          throw new TypeError("connection dropped after save");
        if (payload.kind === "arrangement")
          remote.arrangements.push({
            ...payload.value,
            id: payload.id,
            songId: first.id,
            resources: [],
            trashedResources: [],
          });
      } else {
        const target =
          payload.kind === "song"
            ? remote
            : remote.arrangements.find((a) => a.id === payload.id)!;
        Object.assign(target, payload.value);
      }
      return Response.json({ ok: true });
    },
  );
  assert.ok((await syncSongs(user, signal)).transient);
  assert.deepEqual(puts, [primary.id]);
  assert.equal((await pendingSongs(user)).length, 3);
  await syncSongs(user, signal);
  assert.deepEqual(puts, [primary.id, primary.id, extra.id]);
  assert.deepEqual(await pendingSongs(user), []);
  assert.equal(remote.title, "Final");
  const list = await rememberSongs(user, [], 0);
  assert.equal(list[0].title, "Final");
  assert.equal(list[0].arrangements.length, 2);
  assert.deepEqual(
    remote.arrangements.map((a) => a.chart),
    ["[G]Lead", "[C]Band"],
  );
});
test("a locally added arrangement remains selectable when the online song has not synced yet", async (t) => {
  const user = "new-part";
  await rememberSongs(user, [song]);
  const added = await createLibraryArrangement(
    user,
    song,
    arrangementInput.parse({ name: "Choir", musicalKey: "D" }),
    true,
  );
  t.mock.method(globalThis, "fetch", async () => Response.json(song));
  const refreshed = await loadSong(user, song.id, false);
  assert.equal(refreshed.arrangements[1].id, added.id);
  assert.equal((await cachedSong(user, song.id)).arrangements[1].name, "Choir");
});

test("separate ChordPro line edits merge again when the server reconnects", async (t) => {
  const user = "merge-lines";
  const initial = { ...song, arrangements: [{ ...part, chart: "A\nB" }] };
  await rememberSongs(user, [initial]);
  await saveLibraryEdit(user, initial, "a", { chart: "A\n[C]B" }, true);
  const remote = { ...song, arrangements: [{ ...part, chart: "[G]A\nB" }] };
  const writes: any[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (_: string, options: RequestInit) => {
      if (options.method === "GET") return Response.json(remote);
      writes.push(JSON.parse(String(options.body)));
      return Response.json({ ok: true });
    },
  );
  const result = await syncSongs(user, signal);
  assert.deepEqual(result.reviews, {});
  assert.equal(writes[0].base.chart, "[G]A\nB");
  assert.equal(writes[0].value.chart, "[G]A\n[C]B");
});
