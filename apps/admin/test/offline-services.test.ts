import { accountDisplayName } from "../src/access";
import { syncTranspose } from "../src/offline/chart-queue";
import { test } from "node:test";
import assert from "node:assert/strict";
import { IDBFactory } from "fake-indexeddb";
import { OfflineServiceStore, verifyService } from "../src/offline/store";
import { chartIdentity } from "../src/musician/annotations";
import { downloadService } from "../src/offline/download";
import {
  verifyOfflineAccount,
  rememberAccount,
  rememberThumbnail,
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
  let capo = 2;
  const pdfId = options.badPdf || options.interrupt ? "pdf-new" : "pdf-a";
  const request = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    init?.signal?.throwIfAborted();
    if (url === "/api/services/service-a?view=charts") {
      serviceReads++;
      return Response.json({
        ...service,
        revision: options.change && serviceReads > 1 ? 2 : 1,
      });
    }
    if (url === "/api/chart-preferences/services/service-a")
      return Response.json({ "item-a": capo });
    if (url === "/api/chart-preferences/services/service-a/items/item-a") {
      assert.equal(init?.method, "PATCH");
      capo = JSON.parse(String(init?.body)).capo;
      return Response.json({ capo });
    }
    if (url === "/api/songs/song-a")
      return Response.json({
        ...song,
        arrangements: song.arrangements.map((arrangement) => ({
          ...arrangement,
          resources: arrangement.resources.map((resource) =>
            resource.kind === "pdf" ? { ...resource, id: pdfId } : resource,
          ),
        })),
      });
    if (url.startsWith("/api/chart-preferences/annotations/")) {
      const doc = decodeURIComponent(url.split("/").at(-1)!);
      assert.ok(
        doc === "chart:" + chartIdentity(song.arrangements[0].chart) ||
          doc === "pdf:" + pdfId,
      );
      return Response.json([
        {
          id: "275daf9b-54c7-47b3-8de1-5676ed72fd16",
          mark: {
            kind: "text",
            at: [0.25, 0.25],
            text: "Watch the lead",
            color: "#123456",
          },
          anchor: doc.startsWith("pdf:")
            ? { kind: "pdf", page: 0 }
            : {
                kind: "chart",
                row: 0,
                column: 0,
                origin: [0, 0],
                width: 100,
                height: 25,
                font: 16,
              },
        },
      ]);
    }
    if (url === "/api/resources/" + pdfId) {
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
    request,
    store,
  );
  const reopened = new OfflineServiceStore(factory, "offline-test");
  const saved = await reopened.get("alice", "service-a");
  assert.ok(saved);
  assert.equal(saved.songs["song-a"].arrangements.length, 1);
  assert.equal(saved.songs["song-a"].arrangements[0].chart, "[C]Sing together");
  assert.equal(saved.preferences["item-a"], 2);
  assert.equal(saved.annotations?.["arr-a:pdf:pdf-a"][0].anchor.kind, "pdf");
  assert.equal(
    saved.annotations?.[
      "arr-a:chart:" + chartIdentity(song.arrangements[0].chart)
    ][0].anchor.kind,
    "chart",
  );
  assert.ok(saved.pdfs["pdf-a"] instanceof ArrayBuffer);
  assert.equal(new TextDecoder().decode(saved.pdfs["pdf-a"]), await pdf.text());
  const legacy = { ...saved, pdfs: { "pdf-a": pdf } };
  assert.doesNotThrow(() => verifyService(legacy));
  await reopened.put(legacy);
  const refreshed = await downloadService(
    "alice",
    "service-a",
    new AbortController().signal,
    request,
    reopened,
  );
  assert.ok(refreshed.pdfs["pdf-a"] instanceof ArrayBuffer);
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
test("cache refresh reuses PDFs and the shared queue synchronizes transpose without downloading a service", async () => {
  const store = new OfflineServiceStore(new IDBFactory(), "refresh-test");
  const signal = new AbortController().signal;
  await downloadService("alice", "service-a", signal, fixture().request, store);
  await store.updatePreference("alice", "service-a", "item-a", 7, true);
  const { request, calls } = fixture();
  await downloadService("alice", "service-a", signal, request, store);
  assert.ok(!calls.includes("/api/resources/pdf-a"));
  assert.equal(
    (await store.get("alice", "service-a"))?.pendingPreferences?.["item-a"],
    7,
  );
  calls.length = 0;
  await syncTranspose(
    "alice",
    true,
    () => {},
    signal,
    store,
    async <T>(path: string, method?: string, body?: unknown) =>
      (
        await request("/api" + path, { method, body: JSON.stringify(body) })
      ).json() as Promise<T>,
  );
  assert.equal(calls.length, 1);
  assert.ok(
    calls.includes("/api/chart-preferences/services/service-a/items/item-a"),
  );
  const saved = await store.get("alice", "service-a");
  assert.equal(saved?.preferences["item-a"], 7);
  assert.deepEqual(saved?.pendingPreferences, {});
});

test("opening a service extends retention and listing does not", async () => {
  const day = 86400000;
  let now = Date.now();
  const store = new OfflineServiceStore(
    new IDBFactory(),
    "retention-test",
    () => now,
  );
  const signal = new AbortController().signal;
  const first = await downloadService(
    "alice",
    "service-a",
    signal,
    fixture().request,
    store,
  );
  await store.put({
    ...first,
    key: "alice:service-b",
    service: { ...first.service, id: "service-b" },
  });
  now += 13 * day;
  assert.equal((await store.list("alice")).length, 2);
  assert.ok(await store.get("alice", "service-a"));
  now += 2 * day;
  assert.deepEqual(
    (await store.list("alice")).map((record) => record.service.id),
    ["service-a"],
  );
  now += 12 * day;
  assert.equal(await store.get("alice", "service-a"), null);
});

test("offline identity restores the home screen without granting access to Charts", () => {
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
  const photo = "data:image/jpeg;base64,AAAA";
  assert.equal(accountDisplayName(readOfflineAccount(storage)!), "Alice");
  const profile = {
    ...user,
    firstName: "Alice",
    lastName: "Rivera",
    churchName: "Central",
    photoVersion: "first",
  };
  rememberAccount(storage, profile);
  rememberThumbnail(storage, user.id, "first", photo);
  assert.equal(rememberAccount(storage, profile), photo);
  assert.equal(readOfflineAccount(storage)?.photoThumbnail, photo);
  const saved = readOfflineAccount(storage)!;
  assert.equal(accountDisplayName(saved), "Alice Rivera");
  assert.equal(saved.churchName, "Central");
  assert.ok(!values.get(offlineAccountKey)?.includes(user.token));
  rememberAccount(storage, { ...profile, id: "bob" });
  assert.equal(readOfflineAccount(storage)?.photoThumbnail, undefined);
  rememberAccount(storage, { ...profile, photoVersion: "second" });
  rememberThumbnail(storage, user.id, "first", photo);
  assert.equal(readOfflineAccount(storage)?.photoThumbnail, undefined);
  forgetAccount(storage);
  rememberThumbnail(storage, user.id, "second", photo);
  assert.equal(readOfflineAccount(storage), null);
  rememberAccount(storage, { ...user, appAccess: ["songs"] });
  assert.equal(readOfflineAccount(storage)?.id, "alice");
  assert.throws(() => verifyOfflineAccount(storage, "alice"), /not saved/);
  values.set(offlineAccountKey, "invalid");
  assert.equal(readOfflineAccount(storage), null);
});

test("clearing cached Charts services keeps unsynced transpose edits and other users' services", async () => {
  const store = new OfflineServiceStore(new IDBFactory(), "clear-pending-test");
  const saved = await downloadService(
    "alice",
    "service-a",
    new AbortController().signal,
    fixture().request,
    store,
  );
  await store.put({
    ...saved,
    key: "alice:service-b",
    service: { ...saved.service, id: "service-b" },
  });
  await store.put({ ...saved, key: "bob:service-a", user: "bob" });
  await store.updatePreference("alice", "service-a", "item-a", 4, true);

  assert.equal(await store.remove("alice", "service-a", true), 1);
  assert.ok(await store.get("alice", "service-b"));
  assert.equal(await store.remove("alice", undefined, true), 1);
  assert.equal(await store.get("alice", "service-b"), null);
  assert.equal(
    (await store.get("alice", "service-a"))?.pendingPreferences?.["item-a"],
    4,
  );
  assert.ok(await store.get("bob", "service-a"));
});

test("clearing an individual practice chart keeps sibling arrangements and their PDFs", async () => {
  const store = new OfflineServiceStore(new IDBFactory(), "practice-remove");
  const record = await downloadService(
    "alice",
    "service-a",
    new AbortController().signal,
    fixture().request,
    store,
  );
  const saved = record.songs["song-a"];
  const a = saved.arrangements[0];
  const b = {
    ...a,
    id: "arr-b",
    resources: [{ ...a.resources[0], id: "pdf-b" }],
  };
  await store.putPractice({
    key: "alice:song-a",
    user: "alice",
    song: { ...saved, arrangements: [a, b] },
    pdfs: { ...record.pdfs, "pdf-b": await pdf.arrayBuffer() },
  });
  await store.removePractice("alice", "song-a", "arr-a");
  const [remaining] = await store.listPractice("alice");
  assert.deepEqual(
    remaining.song.arrangements.map((a) => a.id),
    ["arr-b"],
  );
  assert.deepEqual(Object.keys(remaining.pdfs), ["pdf-b"]);
  await store.removePractice("alice", "song-a", "arr-b");
  assert.deepEqual(await store.listPractice("alice"), []);
});
test("pending transpose survives restart, expiry, temporary failure and a newer edit during sync", async () => {
  const factory = new IDBFactory(),
    signal = new AbortController().signal;
  let now = Date.now();
  const reopen = () =>
    new OfflineServiceStore(factory, "queue-restart", () => now);
  const store = reopen();
  await downloadService("alice", "service-a", signal, fixture().request, store);
  await store.updatePreference("alice", "service-a", "item-a", 2, true);
  now += 16 * 86400000;
  const next = reopen();
  assert.equal((await next.list("alice")).length, 1);
  assert.equal(await next.remove("alice"), 1);
  const read = () =>
    next
      .get("alice", "service-a", false)
      .then((r) => r?.pendingPreferences?.["item-a"]);
  await syncTranspose(
    "bob",
    true,
    (rows) => assert.equal(rows.length, 0),
    signal,
    next,
  );
  await syncTranspose(
    "alice",
    false,
    (rows) => assert.equal(rows[0].title, "Example"),
    signal,
    next,
  );
  const failure = await syncTranspose(
    "alice",
    true,
    () => {},
    signal,
    next,
    async () => {
      throw new TypeError("offline");
    },
  );
  assert.equal(failure.retry, true);
  assert.equal(await read(), 2);
  await syncTranspose(
    "alice",
    true,
    () => {},
    signal,
    next,
    async <T>() => {
      await next.updatePreference("alice", "service-a", "item-a", 5, true);
      return {} as T;
    },
  );
  assert.equal(await read(), 5);
  await syncTranspose(
    "alice",
    true,
    () => {},
    signal,
    next,
    async <T>() => ({}) as T,
  );
  assert.equal(await read(), undefined);
  now += 16 * 86400000;
  assert.equal((await next.list("alice")).length, 0);
});

test("a same-length corrupt PDF is downloaded again without replacing a valid copy on failure", async () => {
  const store = new OfflineServiceStore(new IDBFactory(), "damage");
  const signal = new AbortController().signal;
  const { request, calls } = fixture();
  const saved = await downloadService(
    "alice",
    "service-a",
    signal,
    request,
    store,
  );
  new Uint8Array(saved.pdfs["pdf-a"] as ArrayBuffer)[12] ^= 1;
  await store.put(saved);
  const fixed = await downloadService(
    "alice",
    "service-a",
    signal,
    request,
    store,
  );
  assert.equal(calls.filter((s) => s === "/api/resources/pdf-a").length, 2);
  assert.equal(
    new TextDecoder().decode(fixed.pdfs["pdf-a"] as ArrayBuffer),
    await pdf.text(),
  );
});
