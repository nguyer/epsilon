import { test } from "node:test";
import assert from "node:assert/strict";
import {
  churchDefaultThemeId,
  defaultStyle,
  slideTextMargins,
  themeAppearance,
  resolveThemeStyle,
  preserveLegacyLineLimit,
  lyricSlides,
  lyricLines,
  themeChanges,
  themeBindingInput,
  themeAppearanceInput,
  type ThemeCatalog,
} from "@church/slides-model";
import { mergeThemeCatalog } from "../src/slides/theme-catalog";
test("themes inherit appearance, preserve lyric structure and allow explicit solid backgrounds", () => {
  const base = themeAppearance({
    ...defaultStyle,
    font: "georgia",
    linesPerSlide: 1,
    contentTransition: "fade",
    contentTransitionMs: 750,
    backgroundTransition: "cut",
    foreground: "#aabbcc",
    backgroundMedia: {
      id: "00000000-0000-4000-8000-000000000001",
      kind: "video",
    },
  });
  const local = { ...defaultStyle, linesPerSlide: 2, breaks: [3] };
  const binding = themeBindingInput.parse({
    themeId: null,
    overrides: { foreground: "#ff0000", backgroundMedia: null },
  });
  const resolved = resolveThemeStyle(local, binding, base);
  assert.equal(resolved.font, "georgia");
  assert.equal(resolved.foreground, "#ff0000");
  assert.equal(resolved.backgroundMedia, undefined);
  assert.equal(resolved.linesPerSlide, 1);
  assert.equal(resolved.contentTransition, "fade");
  assert.equal(resolved.contentTransitionMs, 750);
  assert.equal(resolved.backgroundTransition, "cut");
  assert.deepEqual(resolved.breaks, [3]);
  assert.deepEqual(
    themeChanges(local, { ...local, fontSize: 70, breaks: [5] }),
    { fontSize: 70 },
  );
  assert.equal(
    themeBindingInput.safeParse({ themeId: null, overrides: { breaks: [1] } })
      .success,
    false,
  );
  assert.equal(
    themeAppearanceInput.safeParse({ ...base, linesPerSlide: 4 }).success,
    true,
  );
  assert.equal(
    themeBindingInput.safeParse({
      themeId: null,
      overrides: { shadowAngle: 999 },
    }).success,
    false,
  );
  assert.deepEqual(
    resolveThemeStyle(
      local,
      { themeId: churchDefaultThemeId, overrides: {} },
      base,
    ).foreground,
    base.foreground,
  );
});
test("late theme catalogs cannot roll theme revisions or church defaults backwards", () => {
  const theme = {
    id: "a",
    name: "A",
    style: themeAppearance(defaultStyle),
    revision: 3,
    updatedBy: "test",
    updatedAt: "",
  };
  const previous: ThemeCatalog = {
    themes: [theme, { ...theme, id: "b", name: "B" }],
    defaultThemeId: "b",
    revision: 4,
  };
  const next = {
    themes: [{ ...theme, revision: 1 }],
    defaultThemeId: "a",
    revision: 1,
  };
  const merged = mergeThemeCatalog(previous, next);
  assert.equal(merged.themes.length, 2);
  assert.equal(merged.themes[0].revision, 3);
  assert.equal(merged.defaultThemeId, "b");
});

test("editor initialization and payloads preserve theme links and local layout", async () => {
  const { initialFrame, payload } = await import("../src/slides/editor-state");
  const binding = {
    themeId: churchDefaultThemeId,
    overrides: { fontSize: 64 },
  };
  const item = {
    kind: "song",
    theme: binding,
    style: { ...defaultStyle, linesPerSlide: 2, breaks: [2] },
    slides: [],
    record: { data: null },
  } as any;
  const frame = initialFrame(item);
  assert.deepEqual(frame.document.theme, binding);
  assert.deepEqual((payload(item, frame.document) as any).theme, binding);
  assert.deepEqual((payload(item, frame.document) as any).style.breaks, [2]);
  const { theme, ...custom } = frame.document;
  assert.equal((payload(item, custom) as any).theme, undefined);
});

test("theme editor return context survives its URL and restores only the original available item", async () => {
  const { readThemeReturn, themeReturnItem } =
    await import("../src/slides/theme-return");
  const serviceId = "00000000-0000-4000-8000-000000000010",
    itemId = "00000000-0000-4000-8000-000000000011";
  const context = readThemeReturn(
    new URL(
      `http://local/slides/themes/${churchDefaultThemeId}?returnService=${serviceId}&returnItem=${itemId}&returnSlide=2`,
    ),
  );
  assert.deepEqual(context, { serviceId, itemId, slide: 2 });
  const item = { id: itemId },
    room = {
      service: { id: serviceId, archivedAt: null },
      items: [item],
    } as any;
  assert.equal(themeReturnItem(room, context), item);
  assert.equal(themeReturnItem({ ...room, items: [] }, context), undefined);
  assert.equal(
    themeReturnItem(
      { ...room, service: { ...room.service, archivedAt: "2026-11-18" } },
      context,
    ),
    undefined,
  );
  assert.equal(
    readThemeReturn(
      new URL("http://local/slides/themes?returnService=bad&returnItem=bad"),
    ),
    null,
  );
});

test("the Slides toolbar can bookmark a return to the controller without opening an item editor", async () => {
  const { readThemeReturn, themeReturnParams } =
    await import("../src/slides/theme-return");
  const serviceId = "00000000-0000-4000-8000-000000000010";
  const itemId = "00000000-0000-4000-8000-000000000011";
  for (const id of [itemId, ""]) {
    const context = {
      serviceId,
      itemId: id,
      slide: 2,
      view: "controller" as const,
    };
    const url = new URL("http://local/slides/themes");
    for (const [key, value] of Object.entries(themeReturnParams(context))) {
      if (value != null && value !== "")
        url.searchParams.set(key, String(value));
    }
    assert.deepEqual(readThemeReturn(url), context);
  }
});

test("newer catalogs remove deleted themes and stale catalogs cannot resurrect them", () => {
  const theme = {
    id: "gone",
    name: "Old",
    style: themeAppearance(defaultStyle),
    revision: 2,
    updatedBy: "test",
    updatedAt: "",
  };
  const before: ThemeCatalog = {
    themes: [theme],
    defaultThemeId: churchDefaultThemeId,
    revision: 3,
  };
  const after = mergeThemeCatalog(before, {
    ...before,
    themes: [],
    revision: 4,
  });
  assert.deepEqual(after.themes, []);
  assert.deepEqual(mergeThemeCatalog(after, before).themes, []);
});

test("the item theme picker shows the effective named theme while preserving service-type inheritance internally", async () => {
  const { itemThemeId, itemThemeBinding } =
    await import("../src/slides/theme-catalog");
  const catalog = { defaultThemeId: "global" };
  const binding = itemThemeBinding("youth", "youth");
  assert.equal(binding.useServiceTypeDefault, true);
  assert.equal(itemThemeId(binding, catalog, "youth"), "youth");
  assert.equal(
    itemThemeId(binding, catalog, "sunday"),
    "sunday",
    "A changed service-type default resolves to its actual theme",
  );
  const explicit = itemThemeBinding("other", "youth");
  assert.equal(explicit.useServiceTypeDefault, undefined);
  assert.equal(itemThemeId(explicit, catalog, "sunday"), "other");
  assert.equal(
    itemThemeId(
      themeBindingInput.parse({ themeId: churchDefaultThemeId, overrides: {} }),
      catalog,
    ),
    churchDefaultThemeId,
  );
  assert.equal(itemThemeId(undefined, catalog, "youth"), "custom");
});

test("no-wrap fitting survives theme serialization, inheritance and item overrides", () => {
  assert.equal(defaultStyle.shrinkWithoutWrapping, false);
  const appearance = themeAppearanceInput.parse(
    JSON.parse(
      JSON.stringify(
        themeAppearance({ ...defaultStyle, shrinkWithoutWrapping: true }),
      ),
    ),
  );
  const linked = resolveThemeStyle(
    defaultStyle,
    { themeId: churchDefaultThemeId, overrides: {} },
    appearance,
  );
  assert.equal(linked.shrinkWithoutWrapping, true);
  const override = themeBindingInput.parse({
    themeId: null,
    overrides: { shrinkWithoutWrapping: false },
  });
  assert.equal(
    resolveThemeStyle(defaultStyle, override, appearance).shrinkWithoutWrapping,
    false,
  );
});

test("song limits and transition settings can be overridden independently", () => {
  const theme = themeAppearance({
    ...defaultStyle,
    linesPerSlide: 2,
    contentTransition: "fade",
    contentTransitionMs: 800,
    backgroundTransitionMs: 260,
  });
  const binding = themeBindingInput.parse({
    themeId: churchDefaultThemeId,
    overrides: { linesPerSlide: 1, backgroundTransitionMs: 1200 },
  });
  const lines = lyricLines("One\nTwo\nThree\nFour").lines;
  assert.equal(
    lyricSlides(lines, resolveThemeStyle(defaultStyle, binding, theme)).length,
    4,
  );
  const reset = resolveThemeStyle(
    defaultStyle,
    { ...binding, overrides: {} },
    theme,
  );
  assert.equal(lyricSlides(lines, reset).length, 2);
  assert.deepEqual(
    themeChanges(defaultStyle, {
      ...defaultStyle,
      contentTransitionMs: 220,
      linesPerSlide: 3,
    }),
    { contentTransitionMs: 220, linesPerSlide: 3 },
  );
  assert.equal(
    themeBindingInput.safeParse({
      themeId: null,
      overrides: { contentTransitionMs: 6000 },
    }).success,
    false,
  );
});

test("existing custom song line limits persist and new settings inherit without an explicit override", () => {
  const binding = themeBindingInput.parse({ themeId: null, overrides: {} });
  const theme = themeAppearance({ ...defaultStyle, linesPerSlide: 5 });
  const legacy = preserveLegacyLineLimit(binding, { linesPerSlide: 2 });
  const current = preserveLegacyLineLimit(binding, {
    ...defaultStyle,
    linesPerSlide: 2,
  });
  assert.equal(resolveThemeStyle(defaultStyle, legacy, theme).linesPerSlide, 2);
  assert.equal(
    resolveThemeStyle(defaultStyle, current, theme).linesPerSlide,
    5,
  );
  assert.equal(preserveLegacyLineLimit(binding, { linesPerSlide: 4 }), binding);
});

test("a fade through transparency can be saved independently for content and backgrounds", () => {
  const theme = themeAppearanceInput.parse({
    contentTransition: "fade-through",
    contentTransitionMs: 900,
    backgroundTransition: "fade",
  });
  const item = themeBindingInput.parse({
    themeId: null,
    overrides: {
      backgroundTransition: "fade-through",
      backgroundTransitionMs: 1300,
    },
  });
  const style = resolveThemeStyle(defaultStyle, item, theme);
  assert.equal(style.contentTransition, "fade-through");
  assert.equal(style.contentTransitionMs, 900);
  assert.equal(style.backgroundTransition, "fade-through");
  assert.equal(style.backgroundTransitionMs, 1300);
  assert.equal(defaultStyle.contentTransition, "fade-through");
  assert.equal(defaultStyle.backgroundTransition, "fade");
});

test("text margins default to eight percent and can be overridden independently", () => {
  assert.deepEqual(slideTextMargins({}), { horizontal: 8, vertical: 8 });
  assert.deepEqual(slideTextMargins(themeAppearanceInput.parse({})), {
    horizontal: 8,
    vertical: 8,
  });
  const theme = themeAppearance({
    ...defaultStyle,
    textMarginHorizontal: 15,
    textMarginVertical: 3,
  });
  const binding = themeBindingInput.parse({
    themeId: churchDefaultThemeId,
    overrides: { textMarginVertical: 0 },
  });
  const resolved = resolveThemeStyle(defaultStyle, binding, theme);
  assert.deepEqual(slideTextMargins(resolved), { horizontal: 15, vertical: 0 });
  assert.deepEqual(themeChanges({ ...defaultStyle, ...theme }, resolved), {
    textMarginVertical: 0,
  });
  assert.equal(
    themeAppearanceInput.safeParse({ textMarginHorizontal: 41 }).success,
    false,
  );
  assert.equal(
    themeBindingInput.safeParse({
      themeId: churchDefaultThemeId,
      overrides: { textMarginVertical: -1 },
    }).success,
    false,
  );
});
