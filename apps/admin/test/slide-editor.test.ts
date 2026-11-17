import { test } from "node:test";
import assert from "node:assert/strict";
import { AutoSave, type SaveStatus } from "../src/slides/autosave";
import {
  initialFrame,
  recordChange,
  undoChange,
  reorderSlides,
  removeSlide,
  frameSlides,
  payload,
  type History,
} from "../src/slides/editor-state";
import {
  defaultStyle,
  lyricLines,
  lyricSlides,
  type DeckItem,
  type RecordState,
} from "@church/slides-model";
function record(revision: number): RecordState {
  return {
    key: "item:test",
    revision,
    data: null,
    updatedBy: "test",
    updatedAt: "",
  };
}
function clock() {
  const timers = new Set<() => void>();
  return {
    timers,
    clock: {
      schedule: (fn: () => void) => {
        timers.add(fn);
        return fn as unknown as ReturnType<typeof setTimeout>;
      },
      cancel: (fn: ReturnType<typeof setTimeout>) => {
        timers.delete(fn as unknown as () => void);
      },
    },
  };
}
test("autosave serializes writes, coalesces newer edits and flushes before leaving", async () => {
  const c = clock(),
    calls: { value: number; revision: number }[] = [],
    status: SaveStatus[] = [];
  let release!: (r: RecordState) => void;
  const writer = new AutoSave(
    0,
    0,
    async (value, revision) => {
      calls.push({ value, revision });
      if (calls.length === 1)
        return new Promise<RecordState>((resolve) => {
          release = resolve;
        });
      return record(revision + 1);
    },
    (s) => status.push(s),
    c.clock,
  );
  writer.change(1);
  const first = writer.flush();
  assert.equal(c.timers.size, 0);
  assert.equal(calls.length, 1);
  writer.change(2);
  writer.change(3);
  assert.equal(calls.length, 1);
  assert.equal(writer.flush(), first);
  release(record(1));
  assert.equal(await first, true);
  assert.deepEqual(calls, [
    { value: 1, revision: 0 },
    { value: 3, revision: 1 },
  ]);
  assert.equal(writer.revision, 2);
  assert.equal(writer.pending, false);
  assert.equal(status.at(-1)?.state, "saved");
  // Undo is a new saved revision, never a database revision rollback.
  writer.change(0);
  await writer.flush();
  assert.deepEqual(calls.at(-1), { value: 0, revision: 2 });
  assert.equal(writer.revision, 3);
  writer.dispose();
});
test("conflicts preserve pending edits and stop subsequent automatic writes", async () => {
  const c = clock(),
    status: SaveStatus[] = [];
  let calls = 0;
  const writer = new AutoSave(
    4,
    "original",
    async () => {
      calls++;
      throw Object.assign(new Error("Changed elsewhere"), { status: 409 });
    },
    (s) => status.push(s),
    c.clock,
  );
  writer.change("mine");
  assert.equal(await writer.flush(), false);
  writer.change("more edits");
  assert.equal(await writer.flush(), false);
  assert.equal(calls, 1);
  assert.equal(writer.revision, 4);
  assert.equal(writer.pending, true);
  assert.equal(status.at(-1)?.state, "conflict");
  writer.dispose();
});
test("network retries use the latest queued value and the same expected revision", async () => {
  const c = clock(),
    calls: string[] = [],
    status: SaveStatus[] = [];
  const writer = new AutoSave(
    2,
    "old",
    async (value, revision) => {
      assert.equal(revision, 2);
      calls.push(value);
      if (calls.length === 1) throw new Error("Offline");
      return record(3);
    },
    (s) => status.push(s),
    c.clock,
  );
  writer.change("first");
  assert.equal(await writer.flush(), false);
  assert.equal(status.at(-1)?.state, "error");
  writer.change("newest");
  assert.equal(await writer.retry(), true);
  assert.deepEqual(calls, ["first", "newest"]);
  assert.equal(writer.pending, false);
  writer.dispose();
});
test("remote source changes stop queued writes even when a save is in flight", async () => {
  const c = clock(),
    status: SaveStatus[] = [];
  let release!: (r: RecordState) => void,
    calls = 0;
  const writer = new AutoSave(
    0,
    0,
    async () => {
      calls++;
      return new Promise<RecordState>((resolve) => {
        release = resolve;
      });
    },
    (s) => status.push(s),
    c.clock,
  );
  writer.change(1);
  const pending = writer.flush();
  writer.change(2);
  writer.block("Source changed");
  release(record(1));
  assert.equal(await pending, false);
  assert.equal(calls, 1);
  assert.equal(writer.pending, true);
  assert.equal(status.at(-1)?.state, "conflict");
  writer.dispose();
  assert.equal(c.timers.size, 0);
});
const custom = () =>
  ({
    id: "item",
    kind: "other",
    title: "Welcome",
    arrangementId: null,
    sourceHash: "",
    record: {
      ...record(0),
      data: {
        style: defaultStyle,
        slides: [
          {
            id: "00000000-0000-4000-8000-000000000001",
            title: "One",
            text: "First",
          },
          {
            id: "00000000-0000-4000-8000-000000000002",
            title: "Two",
            text: "Second",
          },
        ],
      },
    },
    style: defaultStyle,
    lines: [],
    warnings: [],
    slides: [
      {
        id: "00000000-0000-4000-8000-000000000001",
        section: "One",
        text: "First",
      },
      {
        id: "00000000-0000-4000-8000-000000000002",
        section: "Two",
        text: "Second",
      },
    ],
  }) satisfies DeckItem;
test("slide reorder and deletion are undoable without losing IDs, content or selection", () => {
  const item = custom(),
    frame = initialFrame(item);
  let history: History = { current: frame, past: [] };
  const [one, two] = item.slides;
  history = recordChange(
    history,
    reorderSlides(item, history.current, one.id, two.id),
  );
  assert.deepEqual(
    history.current.document.slides.map((s) => s.id),
    [two.id, one.id],
  );
  history = recordChange(history, removeSlide(item, history.current, one.id));
  assert.equal(history.current.selected, two.id);
  history = undoChange(history);
  assert.equal(history.current.selected, one.id);
  assert.equal(history.current.document.slides[1].text, "First");
  history = undoChange(history);
  assert.deepEqual(history.current, frame);
  assert.equal(history.past.length, 0);
  assert.deepEqual(
    (payload(item, history.current.document) as any).slides.map(
      (s: any) => s.id,
    ),
    [one.id, two.id],
  );
});
test("song slide content and ordering remain derived solely from ChordPro", () => {
  const lines = lyricLines("[Verse]\n[C]One\nTwo\nThree").lines,
    item: DeckItem = {
      ...custom(),
      kind: "song",
      lines,
      slides: lyricSlides(lines, defaultStyle),
    };
  const frame = initialFrame(item);
  assert.equal(reorderSlides(item, frame, item.slides[0].id, "other"), frame);
  assert.equal(removeSlide(item, frame, item.slides[0].id), frame);
  const changed = {
    ...frame.document,
    style: { ...frame.document.style, linesPerSlide: 1 },
  };
  assert.deepEqual(
    frameSlides(item, changed).map((s) => s.text),
    ["One", "Two", "Three"],
  );
  assert.equal("slides" in payload(item, changed), false);
});

test("the default autosave clock works with browser timer receiver rules", async (t) => {
  const original = globalThis.clearTimeout;
  t.mock.method(
    globalThis,
    "clearTimeout",
    function (this: unknown, timer: ReturnType<typeof setTimeout>) {
      assert.ok(
        this === undefined || this === globalThis,
        "Timer called with a clock object as its receiver",
      );
      original(timer);
    },
  );
  const writer = new AutoSave(
    0,
    "old",
    async () => record(1),
    () => {},
  );
  writer.change("new");
  assert.equal(await writer.flush(), true);
  writer.dispose();
});
