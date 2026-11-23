import { test } from "node:test";
import assert from "node:assert/strict";
import { IDBFactory } from "fake-indexeddb";
import { OfflineServiceStore, verifyService } from "../src/offline/store";
import { downloadService } from "../src/offline/download";
import {
  verifyOfflineAccount,
  rememberAccount,
  readOfflineAccount,
  forgetAccount,
  offlineAccountKey,
} from "../src/offline/account";
const pdf = new Blob(["%PDF-1.4\nexample saved PDF bytes"], {
  type: "application/pdf",
});
const service = {
  id: "service-a",
  title: "Sunday",
  serviceDate: "2026-11-22",
  startTime: "10:00",
  revision: 1,
  items: [
    { id: "item-a", kind: "song", songId: "song-a", arrangementId: "arr-a" },
  ],
};
const song = {
  id: "song-a",
  title: "Example",
  arrangements: [
    {
      id: "arr-a",
      name: "Default",
      chart: "[C]Sing together",
      resources: [
        { id: "pdf-a", kind: "pdf", name: "Music.pdf", bytes: pdf.size },
        { id: "stem-a", kind: "stem", bytes: 1200000000 },
      ],
      trashedResources: [],
    },
    {
      id: "arr-unused",
      chart: "Not in service",
      resources: [],
      trashedResources: [],
    },
  ],
};
function fixture(
  options: {
    badPdf?: boolean;
    change?: boolean;
    interrupt?: AbortController;
  } = {},
) {
  const calls: string[] = [];
  let serviceReads = 0;
  const request = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    init?.signal?.throwIfAborted();
    if (url === "/api/services/service-a") {
      serviceReads++;
      return Response.json({
        ...service,
        revision: options.change && serviceReads > 1 ? 2 : 1,
      });
    }
    if (url === "/api/chart-preferences/services/service-a")
      return Response.json({ "item-a": 2 });
    if (url === "/api/service-types") return Response.json({ types: [] });
    if (url === "/api/songs/song-a") return Response.json(song);
    if (url === "/api/resources/pdf-a") {
      if (options.interrupt) {
        options.interrupt.abort();
        options.interrupt.signal.throwIfAborted();
      }
      return new Response(options.badPdf ? "not a PDF" : pdf);
    }
    throw new Error("Unexpected request: " + url);
  }) as typeof fetch;
  return { request, calls };
}
test("complete charts/PDF downloads survive cold reopening, exclude audio, and are isolated by account", async () => {
  const factory = new IDBFactory(),
    store = new OfflineServiceStore(factory, "offline-test");
  const { request, calls } = fixture();
  await downloadService(
    "alice",
    "service-a",
    new AbortController().signal,
    () => {},
    request,
    store,
  );
  const reopened = new OfflineServiceStore(factory, "offline-test");
  const saved = await reopened.get("alice", "service-a");
  assert.ok(saved);
  assert.equal(saved.songs["song-a"].arrangements.length, 1);
  assert.equal(saved.songs["song-a"].arrangements[0].chart, "[C]Sing together");
  assert.equal(saved.preferences["item-a"], 2);
  assert.equal(await saved.pdfs["pdf-a"].text(), await pdf.text());
  assert.ok(!calls.some((url) => url.includes("stem-a")));
  assert.equal(await reopened.get("bob", "service-a"), null);
  assert.equal((await reopened.list("bob")).length, 0);
  await reopened.put({ ...saved, key: "bob:service-a", user: "bob" });
  await reopened.remove("alice");
  assert.equal((await reopened.list("alice")).length, 0);
  assert.ok(await reopened.get("bob", "service-a"));
});
test("cancelled, incomplete, changing-service and quota-failed updates preserve the previous complete download", async () => {
  const factory = new IDBFactory(),
    store = new OfflineServiceStore(factory, "atomic-test");
  const original = await downloadService(
    "alice",
    "service-a",
    new AbortController().signal,
    () => {},
    fixture().request,
    store,
  );
  for (const options of [
    { badPdf: true },
    { change: true },
    { interrupt: new AbortController() },
  ]) {
    const signal = options.interrupt?.signal ?? new AbortController().signal;
    await assert.rejects(
      downloadService(
        "alice",
        "service-a",
        signal,
        () => {},
        fixture(options).request,
        store,
      ),
    );
    assert.equal(
      (await store.get("alice", "service-a"))?.savedAt,
      original.savedAt,
    );
  }
  class FullStore extends OfflineServiceStore {
    override async put() {
      throw new DOMException("Full", "QuotaExceededError");
    }
  }
  await assert.rejects(
    downloadService(
      "alice",
      "service-a",
      new AbortController().signal,
      () => {},
      fixture().request,
      new FullStore(factory, "atomic-test"),
    ),
    { name: "QuotaExceededError" },
  );
  assert.equal(
    (await store.get("alice", "service-a"))?.savedAt,
    original.savedAt,
  );
  assert.throws(() => verifyService({ ...original, pdfs: {} }), /incomplete/);
});
test("clearing one service preserves the other service and unavailable storage never reports a successful save", async () => {
  const store = new OfflineServiceStore(new IDBFactory(), "clear-test");
  const saved = await downloadService(
    "alice",
    "service-a",
    new AbortController().signal,
    () => {},
    fixture().request,
    store,
  );
  await store.put({
    ...saved,
    key: "alice:service-b",
    service: { ...saved.service, id: "service-b" },
  });
  await store.remove("alice", "service-a");
  assert.equal(await store.get("alice", "service-a"), null);
  assert.ok(await store.get("alice", "service-b"));
  await assert.rejects(
    new OfflineServiceStore(undefined).put(saved),
    /unavailable/,
  );
});
test("offline identity remembers only account details, requires Charts access, and locks on sign-out", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
  const user = {
    id: "alice",
    name: "Alice",
    userType: "User" as const,
    appAccess: ["charts"],
    token: "never-store-this",
  };
  rememberAccount(storage, user);
  assert.ok(!values.get(offlineAccountKey)?.includes("never-store-this"));
  assert.equal(readOfflineAccount(storage)?.id, "alice");
  assert.doesNotThrow(() => verifyOfflineAccount(storage, "alice"));
  assert.throws(() => verifyOfflineAccount(storage, "bob"), /not saved/);
  forgetAccount(storage);
  assert.equal(readOfflineAccount(storage), null);
  rememberAccount(storage, { ...user, appAccess: ["songs"] });
  assert.equal(readOfflineAccount(storage), null);
  values.set(offlineAccountKey, "invalid");
  assert.equal(readOfflineAccount(storage), null);
});
