import { test } from "node:test";
import assert from "node:assert/strict";
import { AutoSave, type SaveStatus } from "../src/slides/autosave";
import {
  clickSlide,
  copySlides,
  pasteSlides,
  selectAllSlides,
  clearSlideGroup,
  initialFrame,
  recordChange,
  undoChange,
  reorderSlides,
  slideListEnd,
  pastLastSlide,
  reordered,
  removeSlide,
  duplicateSlide,
  toggleSlideAudioCue,
  frameSlides,
  payload,
  type History,
} from "../src/slides/editor-state";
import {
  audioActionOnSlide,
  audioActionsFor,
  slideAudioActionsInput,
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
            text: "First",
          },
          {
            id: "00000000-0000-4000-8000-000000000002",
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
        section: "",
        text: "First",
      },
      {
        id: "00000000-0000-4000-8000-000000000002",
        section: "",
        text: "Second",
      },
    ],
  }) satisfies DeckItem;
test("Edit opens the selected overview slide by ID and falls back when that slide is gone", () => {
  const item = custom();
  const [first, second] = item.slides;
  assert.equal(initialFrame(item, second.id).selected, second.id);
  assert.equal(
    initialFrame({ ...item, slides: [second, first] }, first.id).selected,
    first.id,
  );
  assert.equal(
    initialFrame({ ...item, slides: [first] }, second.id).selected,
    first.id,
  );
  assert.equal(initialFrame({ ...item, slides: [] }, second.id).selected, null);
  const lines = lyricLines("[C]One\n\n[G]Two").lines;
  const song = {
    ...item,
    kind: "song",
    lines,
    slides: lyricSlides(lines, defaultStyle),
  };
  assert.equal(initialFrame(song, "lyrics:1").selected, "lyrics:1");
});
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

test("audio actions keep legacy attachments and only match live slides that still exist", () => {
  const id = "88888888-8888-4888-8888-888888888888";
  const item = {
    id,
    title: "Welcome",
    kind: "other",
    arrangementId: null,
    sourceHash: "current",
    audio: { source: "media", id },
    record: record(1),
    style: defaultStyle,
    lines: [],
    warnings: [],
    slides: [
      { id: "a", text: "First", section: "" },
      { id: "b", text: "Last", section: "" },
    ],
  } satisfies DeckItem;
  assert.deepEqual(audioActionsFor(item).playlist, [item.audio]);
  assert.equal(slideAudioActionsInput.parse({}).loop, undefined);
  const audioActions = slideAudioActionsInput.parse({
    loop: true,
    startSlideId: "a",
    stopSlideId: "b",
    fadeSeconds: 1.5,
  });
  assert.equal(audioActions.loop, true);
  const configured = {
    ...item,
    audioActions,
    slides: [...item.slides].reverse(),
  };
  assert.equal(audioActionOnSlide(configured, "a"), "start");
  assert.equal(audioActionOnSlide(configured, "b"), "stop");
  assert.equal(audioActionOnSlide({ ...configured, slides: [] }, "a"), null);
  assert.equal(audioActionOnSlide({ ...configured, kind: "song" }, "a"), null);
  assert.equal(
    audioActionOnSlide(
      {
        ...configured,
        kind: "song",
        audioActions: { ...audioActions, sourceHash: "current" },
      },
      "a",
    ),
    "start",
  );
  assert.equal(
    slideAudioActionsInput.safeParse({ startSlideId: "a", stopSlideId: "a" })
      .success,
    false,
  );
  assert.equal(
    slideAudioActionsInput.safeParse({ fadeSeconds: 31 }).success,
    false,
  );
});

test("thumbnail operations copy slide content and toggle exclusive slide audio cues", () => {
  const id = "88888888-8888-4888-8888-888888888888";
  const media = { id, kind: "image" as const };
  const item = {
    id,
    title: "Welcome",
    kind: "other",
    arrangementId: null,
    sourceHash: "chart",
    record: {
      ...record(1),
      data: { style: defaultStyle, slides: [{ id, text: "Welcome", media }] },
    },
    style: defaultStyle,
    lines: [],
    warnings: [],
    slides: [{ id, text: "Welcome", media, section: "" }],
  } satisfies DeckItem;
  const frame = initialFrame(item);
  const copy = duplicateSlide(item, frame, id, "another-slide");
  assert.equal(copy.selected, "another-slide");
  assert.deepEqual(copy.document.slides, [
    { id, text: "Welcome", media },
    { id: "another-slide", text: "Welcome", media },
  ]);
  assert.equal(frame.document.slides.length, 1);
  assert.equal(
    duplicateSlide({ ...item, kind: "song" }, frame, id, "another-slide"),
    frame,
  );
  const draft = { playlist: [], fadeSeconds: 0 };
  const start = toggleSlideAudioCue(draft, item, "start", id);
  assert.equal(start.startSlideId, id);
  const moved = toggleSlideAudioCue(start, item, "start", "another-slide");
  assert.equal(moved.startSlideId, "another-slide");
  const stop = toggleSlideAudioCue(moved, item, "stop", "another-slide");
  assert.equal(stop.startSlideId, undefined);
  assert.equal(stop.stopSlideId, "another-slide");
  assert.deepEqual(
    toggleSlideAudioCue(stop, item, "stop", "another-slide"),
    draft,
  );
});

test("Undo follows the edit order across audio actions and slide changes", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const audioActions = { playlist: [], fadeSeconds: 0, startSlideId: id };
  const item = {
    id,
    title: "Welcome",
    kind: "other",
    arrangementId: null,
    sourceHash: "",
    record: {
      ...record(1),
      data: { style: defaultStyle, slides: [{ id, text: "Welcome" }] },
    },
    style: defaultStyle,
    lines: [],
    warnings: [],
    slides: [{ id, text: "Welcome", section: "" }],
    audioActions,
  } satisfies DeckItem;
  const original = initialFrame(item);
  const withLoop = {
    ...original,
    document: {
      ...original.document,
      audioActions: { ...audioActions, loop: true },
    },
  };
  const withoutSlide = removeSlide(item, withLoop, id);
  let history = recordChange({ current: original, past: [] }, withLoop);
  history = recordChange(history, withoutSlide);
  assert.equal(history.current.document.audioActions?.startSlideId, undefined);
  assert.equal(history.current.document.slides.length, 0);
  assert.ok(!("audioActions" in payload(item, withLoop.document)));
  history = undoChange(history);
  assert.deepEqual(history.current, withLoop);
  history = undoChange(history);
  assert.deepEqual(history.current, original);
});

test("undoing an action during its save writes the restored action at the next revision", async () => {
  const calls: { loop: boolean; revision: number }[] = [];
  const c = clock();
  let acknowledge!: (result: RecordState) => void;
  const writer = new AutoSave(
    0,
    false,
    (loop, revision) => {
      calls.push({ loop, revision });
      return revision === 0
        ? new Promise((resolve) => {
            acknowledge = resolve;
          })
        : Promise.resolve(record(revision + 1));
    },
    () => {},
    c.clock,
  );
  writer.change(true);
  const saving = writer.flush();
  writer.change(false);
  acknowledge(record(1));
  assert.equal(await saving, true);
  assert.deepEqual(calls, [
    { loop: true, revision: 0 },
    { loop: false, revision: 1 },
  ]);
});

test("slide ranges retain their anchor and grouped moves preserve deck order", () => {
  const item = custom();
  const frame = initialFrame(item);
  frame.document.slides = ["a", "b", "c", "d", "e"].map((id) => ({
    id,
    text: id,
  }));
  const start = clickSlide(frame, "d", false, false);
  const all = selectAllSlides(start);
  assert.deepEqual(all.selection, ["a", "b", "c", "d", "e"]);
  assert.equal(all.selected, "d");
  assert.deepEqual(clearSlideGroup(all), start);
  assert.equal(all.document, start.document);
  const range = clickSlide(start, "a", true, false);
  assert.deepEqual(range.selection, ["a", "b", "c", "d"]);
  const shorter = clickSlide(range, "b", true, false);
  assert.deepEqual(shorter.selection, ["b", "c", "d"]);
  const group = clickSlide(shorter, "c", false, true);
  assert.deepEqual(group.selection, ["b", "d"]);
  assert.equal(clickSlide(group, "b", false, false).selection, undefined);
  const moved = reorderSlides(item, group, "b", "e");
  assert.deepEqual(
    moved.document.slides.map((s) => s.id),
    ["a", "c", "e", "b", "d"],
  );
  assert.deepEqual(
    reorderSlides(item, group, "d", "a").document.slides.map((s) => s.id),
    ["b", "d", "a", "c", "e"],
  );
  assert.equal(reorderSlides(item, group, "d", "b"), group);
});
test("bulk copy and delete each undo in one step and keep slide cues consistent", () => {
  const item = custom();
  const frame = initialFrame(item);
  const [a, b] = item.slides.map((s) => s.id);
  frame.document.audioActions = {
    ...slideAudioActionsInput.parse({}),
    startSlideId: a,
    stopSlideId: b,
    timing: {
      slides: { [a]: { watermark: "show" } },
      loop: { first: a, last: b, seconds: 5 },
    },
  };
  const group = clickSlide(frame, b, false, true);
  let n = 0;
  const copy = duplicateSlide(item, group, a, () => String(++n));
  assert.deepEqual(copy.selection, ["1", "2"]);
  assert.deepEqual(
    copy.document.slides.map((s) => s.text),
    ["First", "Second", "First", "Second"],
  );
  assert.equal(
    copy.document.audioActions?.timing?.slides["1"].watermark,
    "show",
  );
  assert.equal(copy.document.audioActions?.startSlideId, a);
  const deleted = removeSlide(item, group, b);
  assert.equal(deleted.selected, null);
  assert.deepEqual(deleted.document.slides, []);
  assert.equal(deleted.document.audioActions?.startSlideId, undefined);
  assert.equal(deleted.document.audioActions?.stopSlideId, undefined);
  assert.deepEqual(deleted.document.audioActions?.timing, { slides: {} });
  for (const next of [deleted, copy])
    assert.deepEqual(
      undoChange(recordChange({ current: group, past: [] }, next)).current,
      group,
    );
});

test("clipboard snapshots paste across items with fresh IDs and local timings only", () => {
  const source = custom();
  const frame = initialFrame(source);
  const [a, b] = source.slides.map((s) => s.id);
  frame.document.audioActions = {
    ...slideAudioActionsInput.parse({}),
    startSlideId: a,
    timing: { slides: { [b]: { watermark: "show" } } },
  };
  const group = selectAllSlides(frame);
  const clipboard = copySlides(group, b);
  const cut = removeSlide(source, group, b);
  assert.equal(cut.document.slides.length, 0);
  frame.document.slides[0].text = "Later edit";
  const target = { ...custom(), id: "other" };
  const dest = initialFrame(target);
  const original = dest.document.audioActions?.startSlideId;
  let n = 0;
  const paste = () => String(++n);
  const result = pasteSlides(target, dest, clipboard, paste);
  assert.deepEqual(
    result.document.slides.map((s) => s.text),
    ["First", "First", "Second", "Second"],
  );
  assert.deepEqual(result.selection, ["1", "2"]);
  assert.equal(
    result.document.audioActions?.timing?.slides["2"].watermark,
    "show",
  );
  assert.equal(result.document.audioActions?.startSlideId, original);
  const again = pasteSlides(target, result, clipboard, paste);
  assert.deepEqual(again.selection, ["3", "4"]);
  assert.deepEqual(
    again.document.slides.map((s) => s.id),
    [a, "1", "2", "3", "4", b],
  );
  assert.equal(
    pasteSlides(target, dest, Array(51).fill(clipboard[0]), paste),
    dest,
  );
  assert.equal(
    pasteSlides({ ...target, kind: "song" }, dest, clipboard, paste),
    dest,
  );
  assert.deepEqual(
    pasteSlides(source, cut, clipboard, paste).document.slides.map(
      (s) => s.text,
    ),
    ["First", "Second"],
  );
});

test("empty space after the last slide appends even a group containing that slide", () => {
  const last = { top: 100, bottom: 200, right: 260 };
  assert.equal(pastLastSlide({ x: 280, y: 120 }, last), true);
  assert.equal(pastLastSlide({ x: 500, y: 170 }, last), true);
  assert.equal(pastLastSlide({ x: 12, y: 240 }, last), true);
  assert.equal(pastLastSlide({ x: 500, y: 80 }, last), false);
  assert.equal(pastLastSlide({ x: 210, y: 160 }, last), false);
  const slides = ["a", "b", "c", "d"].map((id) => ({ id }));
  assert.deepEqual(
    reordered(slides, ["a"], "a", slideListEnd).map((s) => s.id),
    ["b", "c", "d", "a"],
  );
  assert.deepEqual(
    reordered(slides, ["a", "d"], "d", slideListEnd).map((s) => s.id),
    ["b", "c", "a", "d"],
  );
});
