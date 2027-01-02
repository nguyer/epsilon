import {
  recordChange,
  undoChange,
  type History,
  payload,
} from "../src/slides/editor-state";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultStyle, type DeckItem } from "@church/slides-model";
import {
  LyricSession,
  type LyricStore,
  activeLyricLine,
  updateLyricInput,
  lyricEditorSlides,
} from "../src/slides/lyric-session";
const original = "{soc}\n[G]Sing [D]now\n[A]Amen\n{eoc}\n{chorus}";
function setup(save: LyricStore["save"]) {
  const source = { kind: "song", sourceHash: "initial" } as DeckItem;
  const store = { load: async () => original, save };
  const states: string[] = [];
  const session = new LyricSession(
    source,
    () => store,
    "unsafe",
    (status) => states.push(status.state),
  );
  return { session, states };
}
test("a split reflows thumbnails and repeats before saving and retains the edited span across queued writes", async () => {
  const writes: string[] = [];
  let release!: () => void, started!: () => void;
  const ready = new Promise<void>((resolve) => (started = resolve));
  const wait = new Promise<void>((resolve) => (release = resolve));
  const { session, states } = setup(async (item, chart) => {
    writes.push(chart);
    if (writes.length === 1) {
      started();
      await wait;
    } else assert.equal(item.sourceHash, String(writes.length - 1));
    return { ...item, sourceHash: String(writes.length) };
  });
  await session.load();
  const draft = { start: 0, end: 1, text: "Sing\n\nnow\nAmen", merge: false };
  session.change(draft);
  assert.deepEqual(
    session.preview(draft, defaultStyle)?.map((s) => s.text),
    ["Sing", "now\nAmen", "Sing", "now\nAmen"],
  );
  assert.equal(writes.length, 0);
  const first = session.writer.flush();
  await ready;
  session.change({ ...draft, text: "Sing\n\nnow\nAmen!" });
  release();
  assert.ok(await first);
  assert.deepEqual(writes, [
    original.replace(" [D]", "\n\n[D]"),
    original.replace(" [D]", "\n\n[D]").replace("Amen", "Amen!"),
  ]);
  assert.equal(states.at(-1), "saved");
  session.change({ start: 0, end: 1, text: "Sing now\nAmen", merge: false });
  assert.ok(await session.writer.flush());
  assert.equal(writes.at(-1), original);
  session.writer.dispose();
});
test("invalid partial lyrics never overwrite the chart and can be corrected without leaving the slide", async () => {
  let count = 0;
  const { session, states } = setup(async (item) => {
    count++;
    return item;
  });
  session.change({ start: 0, end: 1, text: "[", merge: false });
  assert.equal(await session.writer.flush(), false);
  assert.equal(count, 0);
  session.change({ start: 0, end: 1, text: "Sing now!\nAmen", merge: false });
  assert.ok(await session.writer.flush());
  assert.equal(count, 1);
  assert.equal(states.at(-1), "saved");
  session.writer.dispose();
});
test("a changed chart stops the lyric queue and keeps the local draft", async () => {
  const { session, states } = setup(async () => {
    throw Object.assign(new Error("stale"), { status: 409 });
  });
  session.change({ start: 0, end: 1, text: "Sing now!\nAmen", merge: false });
  assert.equal(await session.writer.flush(), false);
  assert.equal(states.at(-1), "conflict");
  assert.ok(session.writer.pending);
  session.writer.dispose();
});

test("Undo restores exact chart snapshots across reflow, thumbnail selection and style changes", async () => {
  const writes: string[] = [];
  const { session } = setup(async (item, chart) => {
    writes.push(chart);
    return { ...item, sourceHash: String(writes.length) };
  });
  await session.load();
  let history: History = {
    past: [],
    current: {
      selected: "lyrics:0",
      document: { slides: [], style: defaultStyle },
    },
  };
  const apply = async (next: History) => {
    const prior = history.current.document.lyrics;
    history = next;
    const draft = next.current.document.lyrics;
    if (JSON.stringify(prior) !== JSON.stringify(draft))
      session.change(draft ?? null);
    assert.ok(await session.writer.flush());
  };
  const split = { start: 0, end: 1, text: "Sing\n\nnow\nAmen", merge: false };
  await apply(
    recordChange(history, {
      ...history.current,
      editingLyrics: true,
      document: { ...history.current.document, lyrics: split },
    }),
  );
  const divided = original.replace(" [D]", "\n\n[D]");
  assert.equal(writes.at(-1), divided);
  history.current = {
    ...history.current,
    selected: "lyrics:1",
    editingLyrics: false,
  };
  const correction = {
    start: 1,
    end: 2,
    anchor: session.chart(split)!,
    text: "now\nAmen!",
    merge: false,
  };
  await apply(
    recordChange(history, {
      ...history.current,
      editingLyrics: true,
      document: { ...history.current.document, lyrics: correction },
    }),
  );
  assert.equal(writes.at(-1), divided.replace("Amen", "Amen!"));
  await apply(
    recordChange(history, {
      ...history.current,
      document: {
        ...history.current.document,
        style: { ...defaultStyle, fontSize: 65 },
      },
    }),
  );
  assert.ok(!("lyrics" in payload(session.current, history.current.document)));
  await apply(undoChange(history));
  assert.equal(history.current.document.style.fontSize, defaultStyle.fontSize);
  assert.equal(writes.length, 2);
  await apply(undoChange(history));
  assert.equal(writes.at(-1), divided);
  assert.equal(history.current.selected, "lyrics:1");
  await apply(undoChange(history));
  assert.equal(writes.at(-1), original);
  assert.equal(history.current.selected, "lyrics:0");
  assert.equal(history.past.length, 0);
  session.writer.dispose();
});
test("undo during an in-flight save writes the original against the returned revision", async () => {
  const writes: string[] = [];
  let release!: () => void, begin!: () => void;
  const ready = new Promise<void>((r) => (begin = r));
  const hold = new Promise<void>((r) => (release = r));
  const { session } = setup(async (item, chart) => {
    writes.push(chart);
    if (writes.length === 1) {
      begin();
      await hold;
    } else assert.equal(item.sourceHash, "new");
    return { ...item, sourceHash: "new" };
  });
  session.change({ start: 0, end: 1, text: "Sing now!\nAmen", merge: false });
  const saving = session.writer.flush();
  await ready;
  session.change(null);
  release();
  assert.ok(await saving);
  assert.deepEqual(writes, [original.replace("now", "now!"), original]);
  session.writer.dispose();
});
test("double Enter selects an empty editing slot before typing and doesn't project it", async () => {
  const { session } = setup(async (item) => item);
  await session.load();
  const text = "Sing now\nAmen";
  for (const first of ["\n", "\n\n"]) {
    const line = updateLyricInput(
      { start: 0, end: 1, text: text + first, merge: false },
      text,
      true,
    );
    assert.equal(line.prefix, undefined);
    const split = updateLyricInput(
      { ...line, text: line.text + "\n" },
      line.text,
      true,
    );
    assert.equal(split.text, "");
    assert.equal(session.chart(split), original);
    const preview = lyricEditorSlides(
      session.preview(split, defaultStyle)!,
      split,
    );
    assert.deepEqual(
      preview.map((s) => s.text),
      [text, "", text],
    );
    assert.equal(
      preview.find((s) => s.start === activeLyricLine(split))?.text,
      "",
    );
    const typed = { ...split, text: "New" };
    assert.deepEqual(
      session.preview(typed, defaultStyle)?.map((s) => s.text),
      [text, "New", text, "New"],
    );
    assert.equal(session.chart(typed), original.replace("Amen", "Amen\n\nNew"));
  }
  session.writer.dispose();
});
test("clearing the last lyrics autosaves and undo restores the chart", async () => {
  const writes: string[] = [];
  const session = new LyricSession(
    { kind: "song", sourceHash: "initial" } as DeckItem,
    () => ({
      load: async () => "Only line",
      save: async (item, chart) => {
        writes.push(chart);
        return item;
      },
    }),
    "invalid",
    () => {},
  );
  const draft = { start: 0, end: 0, text: "", merge: false };
  session.change(draft);
  assert.ok(await session.writer.flush());
  assert.deepEqual(session.preview(draft, defaultStyle), []);
  assert.equal(lyricEditorSlides([], draft)[0].text, "");
  session.change(null);
  assert.ok(await session.writer.flush());
  assert.deepEqual(writes, ["", "Only line"]);
  session.writer.dispose();
});
