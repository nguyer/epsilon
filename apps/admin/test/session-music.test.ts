import { test } from "node:test";
import assert from "node:assert/strict";
import { IDBFactory } from "fake-indexeddb";
import type { Resource, Song } from "@church/music-model";
import type { DeckItem } from "@church/slides-model";
import { markSharedAudio, AudioRangeCache } from "../src/audio/range-cache";
import { DeviceAudioStore } from "../src/audio/device-store";
import {
  audioRole,
  readRoster,
  sharingAudioRole,
} from "../src/slides/controller-roster";
import { PresentationTransfers } from "../src/slides/presentation-transfers";
import {
  audioPrefix,
  musicFiles,
  musicRange,
  projectMusic,
} from "../src/slides/session-music";

test("sharing defaults to presentation sound on the host and silent controllers", () => {
  assert.deepEqual(sharingAudioRole(true), {
    presentation: true,
    music: false,
  });
  assert.deepEqual(sharingAudioRole(false), {
    presentation: false,
    music: false,
  });
  assert.equal(sharingAudioRole(false, true).music, false);
});

test("sharing preserves active music and explicit session choices take precedence", () => {
  assert.deepEqual(sharingAudioRole(true, true), {
    presentation: true,
    music: true,
  });
  assert.deepEqual(sharingAudioRole(true, true, { music: false }), {
    presentation: true,
    music: false,
  });
  assert.deepEqual(
    sharingAudioRole(true, false, { presentation: false, music: true }),
    { presentation: false, music: true },
  );
  assert.deepEqual(sharingAudioRole(false, false, { music: true }), {
    presentation: false,
    music: true,
  });
});

test("presentation and music can be assigned independently on multiple devices", () => {
  const hostAudio = { music: false, presentation: true },
    audio = { music: true, presentation: true };
  const roster = readRoster({
    hostAudio,
    controllers: [
      { name: "Tablet", audio },
      { name: "Phone", audio },
    ],
    self: 0,
  });
  assert.deepEqual(roster?.hostAudio, hostAudio);
  assert.deepEqual(
    roster?.controllers.map((c) => c.audio),
    [audio, audio],
  );
  assert.equal(audioRole({ music: "false", presentation: true }), undefined);
});
const file = {
  id: "stem",
  kind: "stem",
  musicalKey: "C",
  name: "Keys.wav",
  mime: "audio/wav",
  bytes: 1150000,
} as Resource;
test("music manifest limits sharing to scheduled arrangements and scoped files", () => {
  const song = {
    id: "song",
    title: "Hymn",
    lyrics: "private",
    arrangements: [
      {
        id: "arr",
        name: "Band",
        musicalKey: "C",
        chart: "private",
        resources: [file, { ...file, id: "unused", musicalKey: "G" }],
      },
      { id: "other", resources: [] },
    ],
  } as unknown as Song;
  const music = projectMusic(
    [{ songId: "song", arrangementId: "arr" } as DeckItem],
    { songs: { song }, media: {} },
    [file],
    [],
    { arr: "", other: "private" },
  );
  assert.ok(music);
  assert.equal(JSON.stringify(music).includes("private"), false);
  assert.equal(music.songs.song.arrangements.length, 1);
  const files = musicFiles(music);
  assert.deepEqual([...files.keys()], ["stem"]);
  assert.equal(musicRange(files, audioPrefix + "stem/0/31")?.end, 31);
  for (const path of [
    "unused/0/1",
    "stem/1/0",
    "stem//0",
    "stem/0/1150000",
    "stem/-1/1",
    "stem/0/1/2",
  ])
    assert.equal(musicRange(files, audioPrefix + path), undefined);
});
test("visual reprioritization preserves shared music blocks and a subsequent download reuses them", async () => {
  const bytes = new Uint8Array(file.bytes);
  bytes.fill(87);
  bytes[1100000] = 121;
  const store = new DeviceAudioStore(new IDBFactory(), "peer");
  const cache = new AudioRangeCache(store, async () => {
    throw Error("server offline");
  });
  cache.setUser("user");
  const signal = new AbortController().signal;
  let reads = 0;
  const channel = {
    allowed: () => true,
    wait: async () => {},
    fail: () => assert.fail("unexpected failure"),
    read: async () => {
      reads++;
      return new Blob([bytes]);
    },
  };
  const host: PresentationTransfers = new PresentationTransfers({
    ...channel,
    send(data) {
      queueMicrotask(() => {
        void guest.receive(
          typeof data === "string" ? data : data.slice().buffer,
        );
      });
    },
  });
  const guest: PresentationTransfers = new PresentationTransfers({
    ...channel,
    send(data) {
      guest.prioritize(["video"]);
      setImmediate(() => {
        void host.serve(data);
      });
    },
  });
  try {
    const download = () =>
      cache.save(
        [file],
        signal,
        () => {},
        undefined,
        true,
        async (r, start, end) => {
          const block = await guest.request(
            audioPrefix + r.id + "/" + start + "/" + end,
          );
          assert.ok(block);
          return block.arrayBuffer();
        },
      );
    guest.prioritize([]);
    await download();
    await download();
    assert.equal(reads, 1);
    assert.deepEqual(
      new Uint8Array(
        await cache.range(file, 1099999, 1100001, signal, "playback", true),
      ),
      new Uint8Array([87, 121, 87]),
    );
  } finally {
    host.close();
    guest.close();
  }
});
test("peer files use distinct storage without changing mixer resource IDs", async () => {
  const peer = { ...file };
  markSharedAudio(peer);
  assert.equal(peer.id, file.id);
  const cache = new AudioRangeCache(
    new DeviceAudioStore(new IDBFactory(), "separate"),
    async () => {
      throw Error("Offline");
    },
  );
  cache.setUser("user");
  const signal = new AbortController().signal;
  await cache.save(
    [peer],
    signal,
    () => {},
    undefined,
    true,
    async (_, start, end) => new ArrayBuffer(end - start + 1),
  );
  assert.equal(
    (await cache.range(peer, 0, 11, signal, "playback", true)).byteLength,
    12,
  );
  await assert.rejects(cache.range(file, 0, 11, signal, "playback", true));
});
