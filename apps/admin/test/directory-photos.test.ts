import { test } from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { refreshPhotos, readPhotos } from "../src/offline/directory-photos";
import { preloadPhotos } from "../src/offline/preload";
import { saveCreationData } from "../src/offline/plans";
const signal = new AbortController().signal;
const ada = { id: "ada", photoVersion: "v1" };
const bob = { id: "bob", photoVersion: "b" };
test("one thumbnail per version across People and Plans, isolated by viewer", async () => {
  const calls: string[] = [];
  const load = async (url: string) => {
    calls.push(url);
    return "data:image/jpeg;base64,AAAA";
  };
  await Promise.all([
    refreshPhotos(
      "member",
      "people",
      [ada, bob, { id: "empty" }],
      true,
      signal,
      load,
    ),
    refreshPhotos("member", "scheduling", [ada], false, signal, load),
  ]);
  assert.deepEqual(calls, [
    "/api/people/users/ada/photo?v=v1",
    "/api/people/users/bob/photo?v=b",
  ]);
  assert.deepEqual(await readPhotos("other"), {});
  assert.deepEqual(Object.keys(await readPhotos("member")).sort(), [
    "ada:v1",
    "bob:b",
  ]);
  await refreshPhotos(
    "member",
    "scheduling",
    [{ ...ada, photoVersion: "v2" }],
    false,
    signal,
    load,
  );
  assert.equal(calls.at(-1), "/api/scheduling/users/ada/photo?v=v2");
  assert.deepEqual(Object.keys(await readPhotos("member")).sort(), [
    "ada:v2",
    "bob:b",
  ]);
  await refreshPhotos(
    "member",
    "people",
    [{ ...ada, photoVersion: null }],
    true,
    signal,
    load,
  );
  assert.deepEqual(await readPhotos("member"), {});
});
test("a missing photo does not prevent saving other users and retries on refresh", async () => {
  const users = [ada, bob];
  await refreshPhotos("staff", "people", users, true, signal, async (url) => {
    if (url.includes("/ada/")) throw new Error("offline");
    return "b";
  });
  assert.deepEqual(await readPhotos("staff"), { "bob:b": "b" });
  await refreshPhotos("staff", "people", users, true, signal, async () => "a");
  assert.deepEqual(await readPhotos("staff"), { "ada:v1": "a", "bob:b": "b" });
});
test("Plans-only sign-in uses scheduling access, read-only Plans does not request directory images", async (t) => {
  const user = {
    id: "planner",
    userType: "User" as const,
    appAccess: ["plans"],
    name: "Planner",
  };
  await saveCreationData(
    user.id,
    {
      groups: [],
      members: [],
      roles: [],
      users: [{ ...ada, firstName: "Ada", lastName: "", name: "ada" }],
    },
    [],
  );
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    calls.push(url);
    return new Response(null, { status: 404 });
  });
  await preloadPhotos({ ...user, appAccess: [] }, signal);
  assert.deepEqual(calls, []);
  await preloadPhotos(user, signal);
  assert.deepEqual(calls, ["/api/scheduling/users/ada/photo?v=v1"]);
});
