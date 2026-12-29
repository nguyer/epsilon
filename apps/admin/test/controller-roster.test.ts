import { test } from "node:test";
import assert from "node:assert/strict";
import { controllerLabels, readRoster } from "../src/slides/controller-roster";

test("identically named controllers can identify their own row without sharing pairing information", () => {
  const label = {
    name: "Edge",
    displayName: "Alex Kim",
    kind: "desktop" as const,
  };
  const devices = ["a", "b"].map((key) => ({ ...label, key, host: "private" }));
  const controllers = controllerLabels(devices);
  assert.deepEqual(controllers, [label, label]);
  assert.deepEqual(readRoster({ controllers, self: 1 }), {
    controllers: [label, label],
    self: 1,
  });
  assert.deepEqual(readRoster({ controllers: devices, self: 0 }), {
    controllers,
    self: 0,
  });
});
test("reject invalid roster sizes, indices and labels", () => {
  const device = { name: "Phone" };
  for (const self of [null, -1, 1, 0.5, "0"])
    assert.equal(readRoster({ controllers: [device], self }), undefined);
  for (const controllers of [
    [],
    Array(9).fill(device),
    [null],
    [{ name: "a".repeat(49) }],
    [{ ...device, kind: "unknown" }],
    [{ ...device, displayName: {} }],
  ])
    assert.equal(readRoster({ controllers, self: 0 }), undefined);
});

test("controller rows keep distinct session slots as peers leave", () => {
  const controllers = [
    { name: "Phone", slot: 2 },
    { name: "Phone", slot: 5 },
  ];
  assert.deepEqual(
    readRoster({ controllers, self: 0 })?.controllers.map((c) => c.slot),
    [2, 5],
  );
  assert.equal(
    readRoster({ controllers: controllers.slice(1), self: 0 })?.controllers[0]
      .slot,
    5,
  );
  assert.equal(
    readRoster({ controllers: [controllers[0], controllers[0]], self: 0 })
      ?.controllers[0].slot,
    undefined,
  );
});

test("device roles retain their output IDs without leaking session credentials", () => {
  const controllers = [
    { name: "Monitor", outputId: "confidence", grant: "private" },
    { name: "Booth", outputId: "stream" },
    { name: "Phone" },
  ];
  const roster = readRoster({ controllers, self: 2 });
  assert.deepEqual(
    roster?.controllers.map((d) => d.outputId),
    ["confidence", "stream", undefined],
  );
  assert.doesNotMatch(JSON.stringify(roster), /private/);
  for (const outputId of ["", false, 42, "x".repeat(65)])
    assert.equal(
      readRoster({ controllers: [{ name: "Screen", outputId }], self: 0 }),
      undefined,
    );
});

test("backup labels follow the designated controller even with identical names", () => {
  const controllers = [{ name: "Tablet" }, { name: "Tablet", backup: true }];
  for (const self of [0, 1]) {
    const roster = readRoster({ controllers, self });
    assert.equal(roster?.controllers[0].backup, undefined);
    assert.equal(roster?.controllers[1].backup, true);
  }
});

test("device readiness follows each controller and filters malformed progress", () => {
  const roster = readRoster({
    self: 0,
    hostProgress: 100,
    controllers: [
      { name: "Phone", progress: 46 },
      { name: "Tablet", progress: "attention" },
      { name: "Bad", progress: 101 },
    ],
    reconnecting: [
      { slot: 4, name: "Display", outputId: "stream", grant: "private" },
    ],
  });
  assert.equal(roster?.hostProgress, 100);
  assert.deepEqual(
    roster?.controllers.map((c) => c.progress),
    [46, "attention", undefined],
  );
  assert.equal(roster?.reconnecting?.[0].outputId, "stream");
  assert.doesNotMatch(JSON.stringify(roster), /private/);
});
test("partial progress never implies a ready backup", async () => {
  const { readiness } = await import("../src/slides/preflight");
  assert.equal(readiness({ stored: 0, done: 0, total: 0, partial: 0 }), 100);
  assert.equal(readiness({ stored: 1, done: 1, total: 2, partial: 0.5 }), 75);
  assert.equal(
    readiness({ stored: 1, done: 2, total: 2, partial: 0 }),
    "attention",
  );
  assert.equal(readiness({ stored: 2, done: 2, total: 2, partial: 0 }), 100);
});
