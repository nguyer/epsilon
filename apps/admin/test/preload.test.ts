import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { catalogTasks, preloadCatalogs } from "../src/offline/preload";
import { practiceSongs } from "../src/offline/songs";
import { readCatalog } from "../src/offline/catalog";
import { planLibrary, readDirectory } from "../src/offline/plans";
import type { CurrentUser } from "../src/access";

test("sign-in warms only authorized catalogs and keeps practice charts scoped to their account", async (t) => {
  const reader: CurrentUser = {
    id: "reader",
    name: "Reader",
    appAccess: [],
    userType: "User",
  };
  const calls: string[] = [];
  const song = {
    id: "song",
    title: "Test",
    folderId: "folder",
    arrangements: [{ id: "a", chart: "[D]Test" }],
  };
  const directory = { groups: [], roles: [], users: [], members: [] };
  const endpoints: Record<string, unknown> = {
    "/service-types": { types: [], themes: [] },
    "/songs/charts?offline=true": [song],
    "/pads": [],
    "/media/catalog": { assets: [], folders: [] },
    "/slides/themes": { themes: [] },
    "/people": directory,
    "/songs/folders": [{ id: "folder", name: "Music" }],
    "/songs?summary=true&offline=true": [song],
    "/songs?planning=true": [song],
    "/services?templates=only": [],
    "/scheduling/directory": directory,
  };
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { setItem() {} },
  });
  t.after(() => {
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const path = url.slice(4);
    calls.push(path);
    return Response.json(endpoints[path] ?? null);
  });
  async function signin(user: CurrentUser) {
    calls.length = 0;
    const retry = await preloadCatalogs(
      catalogTasks(user),
      new AbortController().signal,
    );
    assert.equal(retry.length, 0);
    return [...calls].sort();
  }
  assert.deepEqual(await signin({ ...reader, mustChangePassword: true }), []);
  assert.deepEqual(await signin(reader), ["/service-types"]);
  assert.deepEqual(
    await signin({ ...reader, id: "charts", appAccess: ["charts"] }),
    ["/pads", "/service-types", "/songs/charts?offline=true"],
  );
  assert.equal((await practiceSongs("charts", false))[0].title, "Test");
  assert.deepEqual(await practiceSongs(reader.id, false), []);
  assert.deepEqual(
    await signin({ ...reader, id: "slides", appAccess: ["slides"] }),
    ["/media/catalog", "/pads", "/service-types", "/slides/themes"],
  );
  assert.deepEqual(
    await signin({ ...reader, id: "admin", userType: "Admin" }),
    Object.keys(endpoints)
      .filter((k) => !k.startsWith("/songs/charts"))
      .sort(),
  );
  assert.deepEqual(await readCatalog("admin", "people"), directory);
  assert.deepEqual(await readDirectory("admin"), directory);
  assert.equal((await planLibrary("admin")).songs[0].id, "song");
  assert.equal((await practiceSongs("admin", true))[0].folderName, "Music");
});
test("catalog preloading isolates transient failures, limits concurrency and stops after logout", async () => {
  let running = 0,
    peak = 0,
    completed = 0;
  const fail = async () => {
    throw new TypeError("offline");
  };
  const succeed = async () => {
    peak = Math.max(peak, ++running);
    await Promise.resolve();
    running--;
    completed++;
  };
  const controller = new AbortController();
  let synced = 0;
  const retry = await preloadCatalogs(
    [succeed, succeed, fail, succeed],
    controller.signal,
    () => synced++,
  );
  assert.equal(synced, 3);
  assert.deepEqual(retry, [fail]);
  assert.equal(peak, 2);
  assert.equal(completed, 3);
  controller.abort();
  await preloadCatalogs([succeed], controller.signal);
  assert.equal(completed, 3);
});
