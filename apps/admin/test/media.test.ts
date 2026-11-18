import { test } from "node:test";
import assert from "node:assert/strict";
import {
  customInput,
  styleInput,
  defaultStyle,
  mediaUrl,
  type DeckItem,
} from "@church/slides-model";
import {
  initialFrame,
  recordChange,
  removeSlide,
  undoChange,
  reorderSlides,
  payload,
  type History,
} from "../src/slides/editor-state";
test("media slides and backgrounds survive editor undo, reorder and serialization", () => {
  const media = {
      id: "00000000-0000-4000-8000-000000000001",
      kind: "image" as const,
    },
    backgroundMedia = {
      id: "00000000-0000-4000-8000-000000000002",
      kind: "video" as const,
    };
  const data = customInput.parse({
    style: { ...defaultStyle, backgroundMedia },
    slides: [
      { id: "00000000-0000-4000-8000-000000000003", text: "", media },
      { id: "00000000-0000-4000-8000-000000000004", text: "Text" },
    ],
  });
  const item = {
    kind: "other",
    style: data.style,
    slides: data.slides.map((s) => ({ ...s, section: "" })),
    record: { data },
  } as DeckItem;
  let history: History = { current: initialFrame(item), past: [] };
  history = recordChange(
    history,
    reorderSlides(
      item,
      history.current,
      "00000000-0000-4000-8000-000000000003",
      "00000000-0000-4000-8000-000000000004",
    ),
  );
  assert.deepEqual(history.current.document.slides[1].media, media);
  history = recordChange(
    history,
    removeSlide(item, history.current, "00000000-0000-4000-8000-000000000003"),
  );
  history = undoChange(history);
  assert.deepEqual(
    (payload(item, history.current.document) as typeof data).slides[1].media,
    media,
  );
  assert.deepEqual(
    history.current.document.style.backgroundMedia,
    backgroundMedia,
  );
  assert.equal(
    styleInput.safeParse({
      ...defaultStyle,
      backgroundMedia: { url: "https://example.com/video.mp4" },
    }).success,
    false,
  );
  assert.equal(mediaUrl(media), `/api/media/assets/${media.id}/content`);
  assert.equal(
    customInput.safeParse({
      style: defaultStyle,
      slides: [
        { id: "00000000-0000-4000-8000-000000000005", text: "Old slide" },
      ],
    }).success,
    true,
  );
});
