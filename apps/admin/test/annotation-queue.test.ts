import { test } from "node:test";
import assert from "node:assert/strict";
import {
  restoreNotes,
  readNoteActivity,
  retryNotes,
  noteActivity,
  hasPendingNotes,
} from "../src/musician/chart-note-store";
import { chartPending } from "../src/offline/store";
import type { SavedService } from "../src/offline/store";

test("restores offline annotations and erasures for the signed-in account without opening Charts", async (t) => {
  const mark = {
    id: "11111111-1111-4111-8111-111111111111",
    mark: { kind: "text", at: [0, 0], text: "Verse", color: "#abc123" },
    anchor: { kind: "pdf", page: 0 },
  };
  const erased = "22222222-2222-4222-8222-222222222222";
  const key = "epsilon.chart-notes.v2:alice:arr-1:pdf:file-1";
  const value = JSON.stringify({
    title: "Example",
    records: [mark],
    pending: [
      [mark.id, mark],
      [erased, null],
    ],
    migrated: [],
  });
  const values = new Map([
    [key, value],
    [key.replace("alice", "bob"), value],
  ]);
  const old = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const nav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const restore = (key: string, desc?: PropertyDescriptor) =>
    desc
      ? Object.defineProperty(globalThis, key, desc)
      : Reflect.deleteProperty(globalThis, key);
  t.after(() => {
    restore("localStorage", old);
    restore("navigator", nav);
  });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      length: 2,
      key: (i: number) => [...values.keys()][i],
      getItem: (k: string) => values.get(k),
      setItem: (k: string, v: string) => values.set(k, v),
    },
  });
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { onLine: true },
  });
  restoreNotes("alice");
  assert.equal(readNoteActivity("alice").pending, 2);
  assert.equal(readNoteActivity("bob").pending, 0);
  assert.ok(hasPendingNotes("alice", "arr-1"));
  const snapshot = {
    user: "alice",
    service: { items: [{ arrangementId: "arr-1" }] },
  } as SavedService;
  assert.ok(chartPending(snapshot));
  let patch: unknown;
  const calls: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (url: string, options: RequestInit) => {
      calls.push(url);
      if (options.method === "PATCH") patch = JSON.parse(String(options.body));
      return Response.json([mark]);
    },
  );
  const done = new Promise<void>((resolve) =>
    noteActivity.addEventListener("change", () => {
      if (!readNoteActivity("alice").pending) resolve();
    }),
  );
  retryNotes("alice");
  await done;
  assert.deepEqual(
    calls,
    Array(2).fill("/api/chart-preferences/annotations/arr-1/pdf%3Afile-1"),
  );
  assert.deepEqual(patch, { put: [mark], remove: [erased] });
  assert.equal(chartPending(snapshot), false);
  assert.deepEqual(JSON.parse(values.get(key)!).pending, []);
  assert.equal(values.get(key.replace("alice", "bob")), value);
});
