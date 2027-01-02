import assert from "node:assert/strict";
import test from "node:test";
import {
  ensureServiceFolder,
  rejectUnhandledFiles,
  serviceMediaPath,
} from "../src/slides/service-media";
const service = {
  id: "a",
  title: "Morning worship",
  serviceTypeName: "Sunday",
  serviceDate: "2026-11-15",
  revision: 1,
  archivedAt: null,
};
test("service media uses the calendar date, even without a start time", () => {
  assert.deepEqual(serviceMediaPath(service, "en"), [
    "Services",
    "Sunday",
    "2026-11-15-Morning worship",
  ]);
  assert.deepEqual(
    serviceMediaPath(
      {
        ...service,
        serviceDate: null,
        serviceTypeName: undefined,
      },
      "en",
    ),
    ["Services", "Morning worship"],
  );
  const [, type, title] = serviceMediaPath(
    {
      ...service,
      serviceTypeName: "A/B",
      title: "C\\D" + "x".repeat(110),
    },
    "en",
  );
  assert.equal(type, "A-B");
  assert.equal(title.length, 100);
  assert.ok(title.startsWith("2026-11-15-C-D"));
});
test("Spanish server uses Servicios and preserves the service type and title", () => {
  assert.deepEqual(serviceMediaPath(service, "es"), [
    "Servicios",
    "Sunday",
    "2026-11-15-Morning worship",
  ]);
});
test("drops reuse folders under the correct parent, including a concurrent creation", async () => {
  const folders = [
    { id: "root", name: "Services", parent: null as string | null },
    { id: "legacy", name: "Sunday", parent: null },
    { id: "a", name: "sunday", parent: "root" },
    {
      id: "b",
      name: "2026-11-15-Morning worship",
      parent: null as string | null,
    },
  ];
  const list = async (parent: string | null) =>
    folders.filter((f) => f.parent === parent);
  let creates = 0;
  const create = async (name: string, parent: string | null) => {
    creates++;
    folders.push({ name, parent, id: "c" });
    throw new Error("Conflict");
  };
  assert.equal(
    await ensureServiceFolder(serviceMediaPath(service, "en"), list, create),
    "c",
  );
  assert.equal(
    await ensureServiceFolder(serviceMediaPath(service, "en"), list, create),
    "c",
  );
  assert.equal(creates, 1);
  assert.equal(folders.at(-1)?.parent, "a");
});
test("a folder failure never falls back to uploading to the root", async () => {
  await assert.rejects(
    ensureServiceFolder(
      serviceMediaPath(service, "en"),
      async () => [],
      async () => {
        throw new Error("Unavailable");
      },
    ),
    /Unavailable/,
  );
});

test("Slides rejects unhandled files but preserves accepted targets and internal drags", () => {
  for (const [types, accepted, blocked] of [
    [["Files"], false, true],
    [["Files"], true, false],
    [["text/plain"], false, false],
  ] as const) {
    const dataTransfer = { types, dropEffect: "copy" } as const;
    let prevented = false;
    rejectUnhandledFiles({
      dataTransfer,
      defaultPrevented: accepted,
      preventDefault() {
        prevented = true;
      },
    });
    assert.equal(prevented, blocked);
    assert.equal(dataTransfer.dropEffect, blocked ? "none" : "copy");
  }
});
