import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  albumImage,
  serviceCovers,
  songCovers,
  warmArtwork,
} from "../src/offline/album-art";
import { preloadArtwork } from "../src/offline/preload";
import { rememberPractice } from "../src/offline/songs";
import { rememberPlan } from "../src/offline/plans";
import type { ServiceDetail } from "@church/planning-model";
import type { Song } from "@church/music-model";

const cover = { arrangementId: "first", version: "blue" };
const shared = { arrangementId: "second", version: "blue" };
const signal = new AbortController().signal;
const jpeg = () =>
  new Response("cover", { headers: { "Content-Type": "image/jpeg" } });
test("song stacks, arrangement editors and service rows reuse the same offline image per account", async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    calls.push(url);
    return jpeg();
  });
  const songs = songCovers([
    {
      albumArt: [cover],
      arrangements: [
        { id: "second", albumArtVersion: "blue" },
        { id: "third", albumArtVersion: "green" },
        { id: "local", albumArtVersion: "upload:file:8" },
      ],
    },
  ]);
  const service = serviceCovers([
    { arrangementId: "second", albumArtVersion: "blue" },
    { arrangementId: null },
  ]);
  await Promise.all([
    warmArtwork("alice", songs, signal),
    warmArtwork("alice", service, signal),
  ]);
  assert.equal(calls.length, 2);
  assert.ok(calls.includes("/api/arrangements/third/album-art/green"));
  assert.equal(
    await (await albumImage("alice", shared, true))?.text(),
    "cover",
  );
  assert.equal(await albumImage("bob", shared, true), undefined);
  assert.equal(
    await albumImage("alice", { ...cover, version: "changed" }, true),
    undefined,
  );
  await warmArtwork("alice", songs, signal);
  assert.equal(calls.length, 2);
});
test("preparation includes scheduled services for read-only users and practice songs for Charts", async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    calls.push(url);
    return jpeg();
  });
  const viewer = {
    id: "member",
    name: "Member",
    userType: "User" as const,
    appAccess: [],
  };
  await rememberPlan(viewer.id, {
    id: "service",
    revision: 1,
    items: [{ arrangementId: "first", albumArtVersion: "blue" }],
  } as ServiceDetail);
  await rememberPractice(viewer.id, [
    {
      id: "song",
      arrangements: [{ id: "practice", albumArtVersion: "gold" }],
    } as Song,
  ]);
  await preloadArtwork(viewer, signal);
  assert.deepEqual(calls, ["/api/arrangements/first/album-art/blue"]);
  await preloadArtwork({ ...viewer, appAccess: ["charts"] }, signal);
  assert.equal(calls[1], "/api/arrangements/practice/album-art/gold");
  assert.equal(calls.length, 2);
});
test("unavailable art can be retried and an HTML response is never persisted", async (t) => {
  let n = 0;
  t.mock.method(globalThis, "fetch", async () =>
    ++n === 1 ? new Response("login") : jpeg(),
  );
  await warmArtwork("retry", [cover], signal);
  assert.equal(await albumImage("retry", cover, true), undefined);
  await warmArtwork("retry", [cover], signal);
  assert.equal(await (await albumImage("retry", cover, true))?.text(), "cover");
});
