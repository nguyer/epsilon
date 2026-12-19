import assert from "node:assert/strict";
import { test } from "node:test";
import {
  customInput,
  defaultStyle,
  lyricBoxKey,
  lyricLines,
  lyricSlides,
  resolveThemeStyle,
  slideBoxInput,
  slideTextBox,
  themeAppearance,
  themeChanges,
} from "@church/slides-model";
import { adjustSlideBox, fitSlideMedia } from "../src/slides/slide-box";

const box = { x: 400, y: 200, width: 300, height: 180 };
const almost = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1e-8);

test("snaps slide boxes by their edges and centers while moving", () => {
  const left = adjustSlideBox(box, "move", -397, 0);
  assert.equal(left.bounds.x, 0);
  assert.equal(left.guides.x, 0);
  const middle = adjustSlideBox(box, "move", 87, 157);
  assert.equal(middle.bounds.x, 490);
  assert.equal(middle.guides.x, 640);
  assert.equal(middle.bounds.y, 360);
  assert.equal(middle.guides.y, 360);
});

test("resizes around the opposite corner or around the original center", () => {
  const corner = adjustSlideBox(box, "top-left", -50, -30, {
    tolerance: 0,
  }).bounds;
  assert.deepEqual(corner, { x: 350, y: 170, width: 350, height: 210 });
  const centered = adjustSlideBox(box, "bottom-right", 80, 40, {
    centered: true,
    tolerance: 0,
  }).bounds;
  assert.deepEqual(centered, { x: 320, y: 160, width: 460, height: 260 });
  assert.deepEqual(adjustSlideBox(box, "bottom-right", 5, -21).guides, {
    x: undefined,
    y: 360,
  });
});

test("fits portrait media to the slide and locks proportions for constrained resizing", () => {
  const portrait = fitSlideMedia(0.5);
  assert.deepEqual(portrait, { x: 460, y: 0, width: 360, height: 720 });
  const smaller = adjustSlideBox(portrait, "bottom-right", -38, -50, {
    ratio: 0.5,
    centered: true,
  }).bounds;
  almost(smaller.width / smaller.height, 0.5);
  almost(smaller.x + smaller.width / 2, 640);
  almost(smaller.y + smaller.height / 2, 360);
  const oversize = adjustSlideBox(smaller, "top-left", -2000, -1000, {
    ratio: 0.5,
  }).bounds;
  assert.equal(slideBoxInput.safeParse(oversize).success, true);
  almost(oversize.width / oversize.height, 0.5);
});

test("stores theme and independent slide positions and scopes song boxes to their lyric range", () => {
  const { lines } = lyricLines("One\nTwo\nThree");
  const theme = { ...themeAppearance(defaultStyle), textBox: box };
  const local = { ...defaultStyle, lyricBoxes: { [lyricBoxKey(0, 2)]: box } };
  const resolved = resolveThemeStyle(
    local,
    { themeId: "00000000-0000-4000-8000-000000000001", overrides: {} },
    theme,
  );
  assert.deepEqual(slideTextBox(resolved), box);
  assert.deepEqual(lyricSlides(lines, resolved)[0].bounds, box);
  assert.equal(
    lyricSlides(lines, { ...resolved, linesPerSlide: 2 })[0].bounds,
    undefined,
  );
  assert.equal("lyricBoxes" in themeAppearance(resolved), false);
  assert.deepEqual(
    themeChanges(resolved, { ...resolved, textBox: undefined }),
    { textBox: null },
  );
  assert.equal(
    resolveThemeStyle(
      local,
      {
        themeId: "00000000-0000-4000-8000-000000000001",
        overrides: { textBox: null },
      },
      theme,
    ).textBox,
    undefined,
  );
  const custom = customInput.parse({
    style: defaultStyle,
    slides: [
      { id: "3f254ba5-2e7f-42b3-9e9b-e5c3235393e2", text: "One", bounds: box },
    ],
  });
  assert.deepEqual(custom.slides[0].bounds, box);
});

test("snaps both box midpoints and dragged edges to the slide center when resizing", () => {
  const middle = adjustSlideBox(box, "bottom-right", 177, 137);
  assert.deepEqual(middle.bounds, { x: 400, y: 200, width: 480, height: 320 });
  assert.deepEqual(middle.guides, { x: 640, y: 360 });
  const edge = adjustSlideBox(box, "bottom-right", -63, 0);
  assert.equal(edge.bounds.width, 240);
  assert.equal(edge.guides.x, 640);
});

test("snaps the projected box when resizing with locked proportions", () => {
  const resized = adjustSlideBox(box, "bottom-right", -35, -90, {
    ratio: 5 / 3,
  });
  almost(resized.bounds.width, 240);
  almost(resized.bounds.height, 144);
  assert.equal(resized.guides.x, 640);
});

test("shows an aligned center line during a centered resize", () => {
  const resized = adjustSlideBox(
    { x: 440, y: 240, width: 400, height: 240 },
    "top-left",
    45,
    60,
    { centered: true },
  );
  assert.deepEqual(resized.guides, { x: 640, y: 360 });
});
