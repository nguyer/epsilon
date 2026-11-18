import { test } from "node:test";
import assert from "node:assert/strict";
import {
  defaultStyle,
  styleInput,
  lyricLines,
  lyricSlides,
} from "@church/slides-model";
import { textAppearance } from "../src/slides/text-style";
test("formatting uses Barlow by default and invalid font/effect values are rejected", () => {
  const style = styleInput.parse({ fontSize: 56, background: "#101820" });
  assert.equal(style.font, "barlow");
  assert.equal(styleInput.parse({ ...style, font: "arial" }).font, "arial");
  assert.equal(style.lineHeight, 1.25);
  assert.equal(style.allCaps, false);
  assert.equal(style.textOutline, false);
  assert.equal(style.textBackgroundOpacity, 0);
  assert.equal(
    styleInput.safeParse({ ...style, font: "untrusted-font" }).success,
    false,
  );
  assert.equal(
    styleInput.safeParse({ ...style, textBackgroundOpacity: 2 }).success,
    false,
  );
  assert.equal(
    styleInput.safeParse({ ...style, outlineWidth: -1 }).success,
    false,
  );
});
test("text effects preserve source lyrics and background opacity applies only to the backplate", () => {
  const style = styleInput.parse({
    ...defaultStyle,
    font: "georgia",
    allCaps: true,
    dropShadow: true,
    textOutline: true,
    outlineColor: "#ff0000",
    outlineWidth: 3,
    textBackground: "#123456",
    textBackgroundOpacity: 0.5,
  });
  const lines = lyricLines("{sov: Verse}\n[C]Mixed case words\n{eov}").lines;
  assert.equal(lyricSlides(lines, style)[0].text, "Mixed case words");
  const css = textAppearance(style);
  assert.equal(css.textTransform, "uppercase");
  assert.equal(css.backgroundColor, "rgba(18,52,86,0.5)");
  assert.equal(css.opacity, undefined);
  assert.match(String(css.textShadow), /rgba/);
  assert.match(String(css.WebkitTextStroke), /#ff0000/);
  assert.match(String(css.fontFamily), /Georgia/);
  assert.deepEqual(styleInput.parse(JSON.parse(JSON.stringify(style))), style);
});

test("shadow geometry, emphasis and line height persist with validated bounds", () => {
  const style = styleInput.parse({
    ...defaultStyle,
    dropShadow: true,
    shadowAngle: 90,
    shadowOffset: 14,
    shadowBlur: 7,
    bold: false,
    fontWeight: 400,
    italic: true,
    lineHeight: 1.5,
  });
  const css = textAppearance(style);
  assert.equal(css.textShadow, "0em 0.25em 0.125em rgba(0,0,0,0.85)");
  assert.equal(css.fontWeight, 400);
  assert.equal(css.fontStyle, "italic");
  assert.deepEqual(styleInput.parse(JSON.parse(JSON.stringify(style))), style);
  for (const invalid of [
    { lineHeight: 0 },
    { shadowBlur: -1 },
    { shadowAngle: 361 },
    { shadowOffset: 99 },
  ])
    assert.equal(styleInput.safeParse({ ...style, ...invalid }).success, false);
});

test("new formatting defaults to Barlow Medium while legacy bold choices retain their weight", () => {
  assert.equal(defaultStyle.font, "barlow");
  assert.equal(defaultStyle.fontWeight, 500);
  assert.equal(defaultStyle.bold, false);
  assert.equal(styleInput.parse({ bold: true }).fontWeight, 700);
  assert.equal(styleInput.parse({ bold: false }).fontWeight, 400);
  assert.equal(styleInput.parse({ fontWeight: 600 }).fontWeight, 600);
  assert.equal(textAppearance(defaultStyle).fontWeight, 500);
  assert.equal(
    styleInput.safeParse({ ...defaultStyle, fontWeight: 550 }).success,
    false,
  );
});
