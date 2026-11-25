import { test } from "node:test";
import assert from "node:assert/strict";
import {
  anchorAnnotation,
  projectAnnotation,
  type AnnotationGeometry,
} from "../src/musician/annotation-anchors";
import {
  readNotes,
  writeNotes,
  annotationSaveQueue,
  notesKey,
  chartPages,
  chartIdentity,
  type Mark,
} from "../src/musician/annotations";
test("annotations survive reopening and remain isolated by music page", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
  const marks: Mark[] = [
    {
      kind: "text",
      at: [0.2, 0.7],
      text: "Watch the leader",
      color: "#112233",
    },
    {
      kind: "pen",
      points: [
        [0, 0],
        [1, 1],
      ],
      color: "#123456",
    },
    {
      kind: "highlight",
      points: [
        [0.1, 0.2],
        [0.8, 0.2],
      ],
      color: "#aabbcc",
    },
  ];
  writeNotes(storage, "pdf-1:0", marks);
  assert.deepEqual(readNotes(storage, "pdf-1:0"), marks);
  assert.deepEqual(readNotes(storage, "pdf-1:1"), []);
  assert.deepEqual(readNotes(storage, "pdf-2:0"), []);
  assert.notEqual(chartIdentity("Old chart"), chartIdentity("New chart"));
});
test("corrupt or future annotations are preserved and storage errors are surfaced", () => {
  for (const value of [
    "broken",
    '{"version":2,"marks":[]}',
    '{"version":1,"marks":[{"kind":"text","at":[5,0],"text":"bad","color":"#ffffff"}]}',
  ]) {
    const storage = { getItem: () => value };
    assert.throws(() => readNotes(storage, "page"));
    assert.equal(storage.getItem(), value);
  }
  assert.throws(
    () =>
      writeNotes(
        {
          setItem: () => {
            throw new Error("Full");
          },
        },
        "page",
        [],
      ),
    /Full/,
  );
  assert.throws(() =>
    writeNotes({ setItem: () => assert.fail("Invalid data written") }, "page", [
      { kind: "pen", points: [[NaN, 0]], color: "#ffffff" },
    ]),
  );
  assert.equal(notesKey("page"), "church.musician.annotations.v1:page");
});
test("editable charts paginate without dropping or duplicating lines", () => {
  const lines = Array.from({ length: 77 }, (_, i) => "Line " + i);
  const pages = chartPages(lines.join("\r\n"));
  assert.equal(pages.length, 3);
  assert.equal(pages.join("\n"), lines.join("\n"));
  assert.equal(chartPages("").length, 1);
});

test("annotation saves batch quick strokes and wait while the next stroke is in progress", (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const writes: unknown[] = [];
  const save = annotationSaveQueue((marks) => writes.push(marks));
  const first = { kind: "pen", color: "#000000", points: [[0, 0]] } as const;
  const stroke = { ...first, points: [[0, 0] as [number, number]] };
  save.enqueue([stroke]);
  context.mock.timers.tick(120);
  save.pause();
  context.mock.timers.tick(1000);
  assert.deepEqual(writes, []);
  const twoStrokes = [stroke, { ...stroke, color: "#112233" }];
  save.enqueue(twoStrokes);
  save.resume();
  context.mock.timers.tick(350);
  assert.deepEqual(writes, [twoStrokes]);
  save.enqueue([stroke]);
  save.flush();
  context.mock.timers.tick(350);
  assert.deepEqual(writes, [twoStrokes, [stroke]]);
});

test("a chart mark follows its source line to a different page after reflow", () => {
  const before: AnnotationGeometry = {
    width: 800,
    height: 600,
    font: 18,
    rows: [
      { row: 5, start: 0, end: 30, left: 20, top: 150, width: 400, height: 26 },
    ],
  };
  const mark: Mark = {
    kind: "text",
    text: "Hold",
    color: "#111111",
    at: [0.3, 0.27],
  };
  const anchor = anchorAnnotation(mark, 0, false, before)!;
  const after: AnnotationGeometry = {
    width: 400,
    height: 500,
    font: 18,
    rows: [
      { row: 5, start: 15, end: 29, left: 20, top: 90, width: 350, height: 26 },
    ],
  };
  const entry = { id: "test", mark, anchor };
  const rows = Array.from(
    { length: 7 },
    () => [] as { start: number; page: number }[],
  );
  rows[6] = [
    { start: 0, page: 1 },
    { start: 15, page: 2 },
  ];
  assert.equal(projectAnnotation(entry, 1, after, rows), undefined);
  const projected = projectAnnotation(entry, 2, after, rows);
  assert.equal(projected?.kind, "text");
  if (projected?.kind !== "text") assert.fail("Expected a text mark");
  assert.ok(Math.abs(projected.at[1] * after.height - 102) < 0.01);
  assert.ok(projected.at[0] < 0.3);
});

test("PDF marks stay on their fixed page at any viewport size", () => {
  const entry = {
    id: "test",
    mark: {
      kind: "highlight",
      points: [[0.3, 0.27]],
      color: "#ffdf42",
      thickness: 35,
    } satisfies Mark,
    anchor: { kind: "pdf" as const, page: 2 },
  };
  const geometry = { width: 400, height: 600, font: 18, rows: [] };
  assert.deepEqual(projectAnnotation(entry, 2, geometry, []), entry.mark);
  assert.equal(projectAnnotation(entry, 3, geometry, []), undefined);
});
