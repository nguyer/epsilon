import { test } from "node:test";
import assert from "node:assert/strict";
import {
  readNotes,
  writeNotes,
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
