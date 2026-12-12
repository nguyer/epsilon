import assert from "node:assert/strict";
import { test } from "node:test";
import {
  defaultStyle,
  itemOutputThemes,
  styleInput,
  resolveThemeStyle,
  themeAppearance,
  themeBindingInput,
} from "@church/slides-model";
import {
  audienceFrame,
  defaultOutputs,
  newOutput,
  outputFromLink,
  outputLink,
  popoutTheme,
  outputThemeResources,
  type AudienceOutput,
} from "../src/slides/output-settings";
import { emptyOutput } from "../src/slides/offline-presentation";

test("built-in live and confidence outputs follow the service item's formatting by default", () => {
  assert.deepEqual(
    defaultOutputs.map(({ kind }) => kind),
    ["audience", "confidence"],
  );
  assert.equal("themeId" in defaultOutputs[0], false);
});

test("popout links carry custom rendering options and take local changes into account", () => {
  const audience = {
    ...newOutput("audience"),
    name: "Stream & recording",
    chromaKey: "#00ff00",
  } as AudienceOutput;
  const link = new URL(
    outputLink("service", audience, "controller"),
    "https://example.test",
  );
  assert.equal(link.pathname, "/slides/services/service/audience");
  assert.equal(
    new URLSearchParams(link.hash.slice(1)).get("controls"),
    "controller",
  );
  assert.deepEqual(outputFromLink(link.hash, undefined, "audience"), audience);
  const legacy =
    "#" +
    new URLSearchParams({
      output: JSON.stringify({ ...audience, verticalAlign: "top" }),
    });
  assert.deepEqual(outputFromLink(legacy, undefined, "audience"), audience);
  const edited = { ...audience, name: "Updated stream" };
  assert.deepEqual(outputFromLink(link.hash, [edited], "audience"), edited);
  assert.equal(
    outputFromLink(link.hash, defaultOutputs, "confidence")?.id,
    "confidence",
  );
  const invalid =
    "#" +
    new URLSearchParams({
      output: JSON.stringify({ ...audience, chromaKey: "url(untrusted)" }),
    });
  assert.equal(
    outputFromLink(invalid, defaultOutputs, "audience")?.id,
    "audience",
  );
});

test("image backgrounds composite over the chroma key while keyed video backgrounds stay hidden", () => {
  const frame = {
    ...emptyOutput,
    style: {
      ...defaultStyle,
      backgroundMedia: {
        id: "a9b2e5d1-765b-4026-977d-c13b18834054",
        kind: "image" as const,
      },
    },
  };
  const stream: AudienceOutput = {
    id: "stream",
    kind: "audience",
    name: "Stream",
    chromaKey: "#00ff00",
    muted: true,
  };
  const keyed = audienceFrame(frame, stream);
  assert.equal(keyed.style.background, "#00ff00");
  assert.deepEqual(keyed.style.backgroundMedia, frame.style.backgroundMedia);
  const video = {
    ...frame,
    style: {
      ...frame.style,
      backgroundMedia: {
        ...frame.style.backgroundMedia,
        kind: "video" as const,
      },
    },
  };
  assert.equal(audienceFrame(video, stream).style.backgroundMedia, undefined);
  assert.equal(audienceFrame(video), video);
  assert.equal(keyed.style.verticalAlign, "center");
  assert.equal(frame.style.verticalAlign, "center");
  assert.ok(frame.style.backgroundMedia);
  assert.equal(audienceFrame(frame), frame);
});

test("themes inherit vertical alignment and items can override it", () => {
  const base = themeAppearance({ ...defaultStyle, verticalAlign: "top" });
  const inherited = themeBindingInput.parse({ themeId: null, overrides: {} });
  const override = themeBindingInput.parse({
    themeId: null,
    overrides: { verticalAlign: "bottom" },
  });
  assert.equal(styleInput.parse({}).verticalAlign, "center");
  assert.equal(
    resolveThemeStyle(defaultStyle, inherited, base).verticalAlign,
    "top",
  );
  assert.equal(
    resolveThemeStyle(defaultStyle, override, base).verticalAlign,
    "bottom",
  );
});

test("a separate output theme changes appearance and leaves the live cue and line breaks intact", () => {
  const frame = {
    ...emptyOutput,
    text: "First line\nSecond line",
    style: { ...defaultStyle, fontSize: 56, breaks: [1, 3], linesPerSlide: 2 },
    itemId: "item",
    slideId: "slide",
  };
  const themeId = "b5b47ec5-e9ca-4685-993a-a9628fc98379";
  const backgroundMedia = {
    id: "a9b2e5d1-765b-4026-977d-c13b18834054",
    kind: "image" as const,
  };
  const style = themeAppearance({
    ...defaultStyle,
    fontSize: 38,
    verticalAlign: "bottom",
    backgroundMedia,
  });
  const config: AudienceOutput = {
    id: "stream",
    kind: "audience",
    name: "Stream",
    themeId,
    muted: true,
  };
  const next = audienceFrame(frame, config, style);
  assert.equal(next.text, frame.text);
  assert.equal(next.itemId, frame.itemId);
  assert.equal(next.slideId, frame.slideId);
  assert.equal(next.style.linesPerSlide, 2);
  assert.deepEqual(next.style.breaks, [1, 3]);
  assert.equal(next.style.fontSize, 38);
  assert.equal(next.style.verticalAlign, "bottom");
  assert.deepEqual(next.style.backgroundMedia, backgroundMedia);
  assert.equal(frame.style.fontSize, 56);
  assert.equal(audienceFrame(frame), frame);
  const keyed = {
    ...config,
    chromaKey: "#00ff00",
  };
  assert.deepEqual(
    audienceFrame(frame, keyed, style).style.backgroundMedia,
    backgroundMedia,
  );
  assert.equal(
    audienceFrame(frame, keyed, style).style.verticalAlign,
    "bottom",
  );
  assert.deepEqual(
    outputThemeResources([config], { [themeId]: style })[0].media,
    [backgroundMedia],
  );
  assert.deepEqual(
    outputThemeResources([keyed], { [themeId]: style })[0].media,
    [backgroundMedia],
  );
  const link = new URL(
    outputLink("service", config, "controller", style),
    "https://example.test",
  );
  assert.deepEqual(popoutTheme(link.hash, config, undefined), style);
  assert.equal(
    popoutTheme(link.hash, config, { [themeId]: { ...style, fontSize: 42 } })
      ?.fontSize,
    42,
  );
  assert.equal(popoutTheme(link.hash, config, {}), undefined);
});

test("an item override takes precedence only on its assigned output and its assets are prepared", () => {
  const themeId = "b5b47ec5-e9ca-4685-993a-a9628fc98379";
  const alternateId = "17af77b6-d704-4de3-a89a-30de51a512e8";
  const stream: AudienceOutput = {
    id: "stream",
    name: "Stream",
    kind: "audience",
    themeId,
    muted: true,
  };
  const room: AudienceOutput = {
    id: "audience",
    name: "Room",
    kind: "audience",
    muted: false,
  };
  const baseTheme = themeAppearance({ ...defaultStyle, fontSize: 38 });
  const alternate = themeAppearance({
    ...defaultStyle,
    fontSize: 49,
    backgroundMedia: {
      id: "a9b2e5d1-765b-4026-977d-c13b18834054",
      kind: "image",
    },
  });
  const themes = { [themeId]: baseTheme, [alternateId]: alternate };
  const item = { outputThemeOverrides: { stream: alternateId } };
  const custom = {
    ...emptyOutput,
    text: "Scripture",
    outputThemeOverrides: itemOutputThemes(item.outputThemeOverrides, themes),
  };
  assert.equal(audienceFrame(custom, stream, baseTheme).style.fontSize, 49);
  assert.equal(audienceFrame(custom, room), custom);
  assert.equal(
    audienceFrame(emptyOutput, stream, baseTheme).style.fontSize,
    38,
  );
  assert.deepEqual(
    outputThemeResources([stream, room], themes, [item]).flatMap(
      ({ media }) => media,
    ),
    [alternate.backgroundMedia],
  );
  assert.equal(
    itemOutputThemes(item.outputThemeOverrides, { [themeId]: baseTheme }),
    undefined,
  );
});
