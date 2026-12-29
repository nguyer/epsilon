import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeChart } from "../src/offline/merge-chart";
import { reconcile } from "../src/slides/collaboration-merge";
test("shared lyrics combine disjoint revisions and keep chord placement", () => {
  assert.equal(
    mergeChart(
      "[D]One\nTwo\nThree",
      "[G]One\nTwo\nThree",
      "[D]One\nTwo\n[C]Three",
    ),
    "[G]One\nTwo\n[C]Three",
  );
  assert.equal(
    mergeChart("Uno\nDos", "Uno\nMedio\nDos", "Primero\nDos"),
    "Primero\nMedio\nDos",
  );
  assert.equal(mergeChart("A", "B", "C"), undefined);
  assert.equal(mergeChart("A", "A\nB", "A\nC"), undefined);
});
test("concurrent chart and key edits combine while overlapping edits require review", () => {
  const base = {
    kind: "lyrics" as const,
    chart: "One",
    key: "C" as const,
    arrangement: "a",
  };
  const current = { ...base, key: "D" as const };
  assert.deepEqual(reconcile(base, current, { ...base, chart: "Two" }), {
    ...current,
    chart: "Two",
  });
  assert.equal(reconcile(base, current, { ...base, key: "G" }), undefined);
});
test("stale order and assignment writes cannot silently replace another edit", () => {
  const a = { kind: "order" as const, ids: ["a", "b", "c"] },
    b = { ...a, ids: ["b", "a", "c"] },
    c = { ...a, ids: ["a", "c", "b"] };
  assert.equal(reconcile(a, b, c), undefined);
  assert.deepEqual(reconcile(b, b, c), c);
  assert.deepEqual(reconcile(a, b, b), b);
  const role = { kind: "assignment" as const, slot: "x", user: null };
  assert.equal(
    reconcile(role, { ...role, user: "one" }, { ...role, user: "two" }),
    undefined,
  );
});
