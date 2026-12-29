import { continueTimeline } from "../src/slides/shared-presenter";
import type { Remote } from "../src/slides/LocalControl";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  automationTarget,
  blackoutOutput,
  confidenceOutput,
  countdownText,
  countdownTextStyle,
  slideResources,
  styleInput,
  themeAppearanceInput,
  themeChanges,
  resolveThemeStyle,
  watermarkInput,
  themeOverridesInput,
  defaultStyle,
  defaultOutputs,
  type AudienceOutput,
  outputForSlide,
  slideAudioActionsInput,
  type DeckItem,
  type Room,
} from "@church/slides-model";
import { setSlideLoopBoundary } from "../src/slides/editor-state";
import { emptyOutput, localCue } from "../src/slides/offline-presentation";
import {
  audienceFrame,
  outputThemeResources,
} from "../src/slides/output-settings";

function fixture() {
  const record = {
    key: "item",
    revision: 1,
    data: null,
    updatedBy: "operator",
    updatedAt: "",
  };
  const item: DeckItem = {
    id: "first-item",
    kind: "other",
    title: "Announcements",
    arrangementId: null,
    sourceHash: "chart",
    lines: [],
    warnings: [],
    style: defaultStyle,
    record,
    slides: ["first", "last"].map((id) => ({ id, text: id, section: "" })),
    audioActions: slideAudioActionsInput.parse({
      timing: {
        slides: { first: { advanceSeconds: 2 } },
        loop: { first: "first", last: "last", seconds: 4 },
      },
    }),
  };
  const next = {
    ...item,
    id: "next-item",
    audioActions: undefined,
    slides: [{ id: "next-slide", text: "Welcome", section: "" }],
  };
  const room: Room = {
    service: {
      id: "service",
      title: "Service",
      revision: 1,
      archivedAt: null,
      startsAt: 10000,
    },
    items: [item, next],
    peers: [],
    live: record,
  };
  return { room, item };
}

test("timed slides use stable references, wrap the loop, and exit into the next item", () => {
  const { room, item } = fixture();
  item.slides[0].text = "first\nloop cue";
  const first = outputForSlide(room, item, item.slides[0], emptyOutput, 1000);
  assert.equal(first.automation?.at, 3000);
  assert.equal(automationTarget(room, first, "timer", 2999), undefined);
  assert.deepEqual(automationTarget(room, first, "timer", 3000), {
    itemId: item.id,
    slideId: "last",
  });
  const last = outputForSlide(room, item, item.slides[1], first, 3000);
  assert.equal(last.automation?.at, 7000);
  assert.deepEqual(last.automation?.loop, { position: 2, length: 2 });
  assert.equal(confidenceOutput(last).nextLine, "first");
  assert.deepEqual(confidenceOutput(last).nextLines, [
    { text: "first", chords: [] },
    { text: "loop cue", chords: [] },
  ]);
  assert.deepEqual(automationTarget(room, last, "timer", 7000), {
    itemId: item.id,
    slideId: "first",
  });
  assert.deepEqual(automationTarget(room, last, "exit-loop"), {
    itemId: "next-item",
    slideId: "next-slide",
  });
  assert.equal(
    automationTarget(
      room,
      blackoutOutput(room, last, { blank: true }),
      "timer",
      7000,
    ),
    undefined,
  );
  item.kind = "song";
  assert.equal(
    outputForSlide(room, item, item.slides[1], last, 3000).automation,
    undefined,
  );
});

test("countdowns hold at zero or advance from a shared duration or service deadline", () => {
  const { room, item } = fixture();
  const countdown = { mode: "duration" as const, seconds: 6, advance: false };
  item.audioActions = slideAudioActionsInput.parse({
    timing: { slides: { first: { countdown } } },
  });
  const frame = outputForSlide(room, item, item.slides[0], emptyOutput, 2000);
  assert.equal(frame.countdownAt, 8000);
  assert.equal(frame.automation, undefined);
  assert.equal(confidenceOutput(frame).countdownAt, 8000);
  assert.equal(countdownText(frame.countdownAt!, 5001), "00:03");
  assert.equal(countdownText(frame.countdownAt!, 9000), "00:00");
  item.audioActions.timing!.slides.first.countdown = {
    ...countdown,
    mode: "service",
    advance: true,
  };
  const offline = localCue(room, emptyOutput, {
    itemId: item.id,
    slideId: "first",
  });
  assert.equal(offline?.countdownAt, 10000);
  const future = outputForSlide(room, item, item.slides[0], emptyOutput, 6000);
  assert.equal(future.automation?.at, 10000);
  const started = outputForSlide(
    room,
    item,
    item.slides[0],
    emptyOutput,
    11000,
  );
  assert.equal(started.automation?.at, 12000);
});

test("only a foreground video's finish can trigger its advance or blackout action", () => {
  const { room, item } = fixture();
  item.audioActions = slideAudioActionsInput.parse({
    timing: { slides: { first: { videoEnd: "black" } } },
  });
  const slide = item.slides[0];
  assert.equal(
    outputForSlide(room, item, slide, emptyOutput).automation,
    undefined,
  );
  slide.media = { id: "11111111-1111-4111-8111-111111111111", kind: "video" };
  const frame = outputForSlide(room, item, slide, emptyOutput, 1000);
  assert.equal(frame.automation?.videoStartedAt, 1000);
  assert.deepEqual(automationTarget(room, frame, "video"), {
    itemId: item.id,
    blank: true,
  });
  item.audioActions.timing!.slides.first.videoEnd = "hold";
  assert.equal(
    outputForSlide(room, item, slide, emptyOutput).automation,
    undefined,
  );
  item.audioActions.timing!.slides.first.videoEnd = "advance";
  assert.deepEqual(
    automationTarget(
      room,
      outputForSlide(room, item, slide, emptyOutput),
      "video",
    ),
    { itemId: item.id, slideId: "last" },
  );
});

test("countdown labels and independent digit style persist without overriding label typography", () => {
  const { room, item } = fixture();
  item.style = {
    ...defaultStyle,
    fontSize: 48,
    italic: true,
    foreground: "#abc123",
  };
  const config = {
    above: "Service begins in",
    below: "Please find a seat",
    style: { fontSize: 88, font: "google:Barlow", foreground: "#eeff00" },
  } as const;
  item.audioActions = slideAudioActionsInput.parse({
    timing: {
      slides: {
        first: {
          countdown: {
            mode: "duration",
            seconds: 30,
            advance: false,
            ...config,
          },
        },
      },
    },
  });
  const frame = outputForSlide(room, item, item.slides[0], emptyOutput, 1000);
  assert.deepEqual(frame.countdown, config);
  assert.equal(frame.style.fontSize, 48);
  assert.equal(countdownTextStyle(frame.style, {}).font, "cmg-mono-digits");
  assert.equal(countdownTextStyle(frame.style, frame.countdown!).fontSize, 88);
  assert.equal(countdownTextStyle(frame.style, frame.countdown!).italic, true);
  assert.equal(confidenceOutput(frame).countdownLabels?.below, config.below);
  assert.equal(
    slideResources([item])[0].countdownFonts?.[0].font,
    "google:Barlow",
  );
});

test("slide context shortcuts set inclusive loop boundaries and repair crossed ranges", () => {
  const { item } = fixture();
  const draft = slideAudioActionsInput.parse({});
  const start = setSlideLoopBoundary(draft, item, item.slides, "first", "last");
  assert.deepEqual(start.timing?.loop, {
    first: "last",
    last: "last",
    seconds: 5,
  });
  const stop = setSlideLoopBoundary(start, item, item.slides, "last", "first");
  assert.deepEqual(stop.timing?.loop, {
    first: "first",
    last: "first",
    seconds: 5,
  });
  assert.equal(
    setSlideLoopBoundary(stop, item, item.slides, "first", "first").timing
      ?.loop,
    undefined,
  );
});

test("slide, theme and countdown styles accept font sizes through 200", () => {
  for (const schema of [
    styleInput,
    themeAppearanceInput,
    themeOverridesInput,
  ]) {
    assert.equal(schema.parse({ fontSize: 200 }).fontSize, 200);
    assert.equal(schema.safeParse({ fontSize: 201 }).success, false);
  }
  const actions = (fontSize: number) => ({
    timing: {
      slides: {
        timer: {
          countdown: {
            mode: "duration",
            seconds: 60,
            advance: false,
            style: { fontSize },
          },
        },
      },
    },
  });
  assert.equal(
    slideAudioActionsInput.parse(actions(200)).timing?.slides.timer.countdown
      ?.style?.fontSize,
    200,
  );
  assert.equal(slideAudioActionsInput.safeParse(actions(201)).success, false);
});

test("watermark cues persist across items and use the cueing item's background transition", () => {
  const { room, item } = fixture();
  const watermark = watermarkInput.parse({
    image: { id: "11111111-1111-4111-8111-111111111111", kind: "image" },
  });
  const [first, last] = item.slides;
  item.style = { ...defaultStyle, watermark };
  item.audioActions = slideAudioActionsInput.parse({
    timing: { slides: { [first.id]: { watermark: "show" } } },
  });
  const live = outputForSlide(room, item, first, emptyOutput);
  assert.deepEqual(live.watermark, watermark);
  assert.deepEqual(live.watermarkTransition, {
    backgroundTransition: defaultStyle.backgroundTransition,
    backgroundTransitionMs: defaultStyle.backgroundTransitionMs,
  });
  assert.deepEqual(outputForSlide(room, item, last, live).watermark, watermark);
  assert.deepEqual(slideResources(room.items)[0].media, [watermark.image]);

  const next = room.items[1];
  const [nextSlide] = next.slides;
  const cue = { itemId: next.id, slideId: nextSlide.id };
  // The audience snapshot can be reloaded after the item that showed the watermark is removed.
  room.items = [next];
  const nextLive = localCue(room, JSON.parse(JSON.stringify(live)), cue);
  assert.equal(nextLive?.itemId, next.id);
  assert.deepEqual(nextLive?.watermark, watermark);
  assert.deepEqual(nextLive?.watermarkTransition, live.watermarkTransition);

  next.style = {
    ...defaultStyle,
    backgroundTransition: "fade-through",
    backgroundTransitionMs: 1200,
    watermark: { ...watermark, corner: "top-left" },
  };
  next.audioActions = slideAudioActionsInput.parse({
    timing: { slides: { [nextSlide.id]: { watermark: "show" } } },
  });
  const repeated = localCue(room, live, cue);
  assert.deepEqual(repeated?.watermark, watermark);
  assert.deepEqual(repeated?.watermarkTransition, live.watermarkTransition);

  next.style.watermark!.image = {
    ...watermark.image,
    id: "22222222-2222-4222-8222-222222222222",
  };
  const blackedOut = blackoutOutput(room, repeated!, { blank: true });
  const resumed = localCue(room, blackedOut, { blank: false });
  assert.equal(resumed?.blank, false);
  assert.deepEqual(resumed?.watermark, watermark);
  assert.deepEqual(resumed?.watermarkTransition, live.watermarkTransition);
  const replacement = localCue(room, live, cue);
  assert.deepEqual(replacement?.watermark, next.style.watermark);
  const transition = {
    backgroundTransition: "fade-through",
    backgroundTransitionMs: 1200,
  };
  assert.deepEqual(replacement?.watermarkTransition, transition);

  next.audioActions.timing!.slides[nextSlide.id].watermark = "clear";
  const cleared = localCue(room, live, cue);
  assert.ok(cleared);
  assert.equal(cleared.watermark, undefined);
  assert.deepEqual(cleared.watermarkTransition, transition);
});

test("watermark cues keep the main and themed outputs independent through slides, blackout and clear", () => {
  const { room, item } = fixture();
  const mainLogo = watermarkInput.parse({
    image: { id: "11111111-1111-4111-8111-111111111111", kind: "image" },
  });
  const streamLogo = watermarkInput.parse({
    image: { id: "22222222-2222-4222-8222-222222222222", kind: "image" },
    corner: "top-left",
  });
  const streamTheme = themeAppearanceInput.parse({
    watermark: streamLogo,
    backgroundTransition: "fade-through",
    backgroundTransitionMs: 900,
  });
  const noWatermark = themeAppearanceInput.parse({});
  const stream: AudienceOutput = {
    id: "stream",
    name: "Stream",
    kind: "audience",
    themeId: "branded",
    muted: true,
  };
  const clean: AudienceOutput = { ...stream, id: "clean", themeId: "clean" };
  const main = defaultOutputs[0] as AudienceOutput;
  room.outputs = [main, stream, clean];
  room.outputThemes = { branded: streamTheme, clean: noWatermark };
  const [first, last] = item.slides;
  item.style = { ...defaultStyle, watermark: mainLogo };
  item.audioActions = slideAudioActionsInput.parse({
    timing: { slides: { [first.id]: { watermark: "show" } } },
  });
  const live = outputForSlide(room, item, first, emptyOutput);
  assert.deepEqual(audienceFrame(live, main).watermark, mainLogo);
  assert.deepEqual(
    audienceFrame(live, stream, streamTheme).watermark,
    streamLogo,
  );
  assert.equal(audienceFrame(live, clean, noWatermark).watermark, undefined);
  assert.equal(
    audienceFrame({ ...live, outputWatermarks: undefined }, clean, noWatermark)
      .watermark,
    undefined,
  );
  assert.deepEqual(
    audienceFrame(live, stream, streamTheme).watermarkTransition,
    {
      backgroundTransition: "fade-through",
      backgroundTransitionMs: 900,
    },
  );
  assert.ok(
    outputThemeResources(room.outputs, room.outputThemes)
      .flatMap(({ media }) => media)
      .some(({ id }) => id === streamLogo.image.id),
  );
  const held = outputForSlide(room, item, last, live);
  const black = blackoutOutput(room, held, { blank: true });
  assert.deepEqual(
    blackoutOutput(room, black, { blank: false }).outputWatermarks,
    held.outputWatermarks,
  );
  const [next] = room.items[1].slides;
  const continued = localCue(room, JSON.parse(JSON.stringify(held)), {
    itemId: room.items[1].id,
    slideId: next.id,
  })!;
  assert.deepEqual(
    audienceFrame(continued, stream, streamTheme).watermark,
    streamLogo,
  );
  assert.equal(
    audienceFrame(continued, clean, noWatermark).watermark,
    undefined,
  );
  room.items[1].audioActions = slideAudioActionsInput.parse({
    timing: { slides: { [next.id]: { watermark: "clear" } } },
  });
  const cleared = outputForSlide(room, room.items[1], next, continued);
  assert.equal(audienceFrame(cleared, main).watermark, undefined);
  assert.equal(
    audienceFrame(cleared, stream, streamTheme).watermark,
    undefined,
  );
});

test("service items can override or remove a theme watermark", () => {
  const watermark = watermarkInput.parse({
    image: { id: "11111111-1111-4111-8111-111111111111", kind: "image" },
  });
  const theme = themeAppearanceInput.parse({ watermark });
  const overrides = themeChanges({ ...defaultStyle, watermark }, defaultStyle);
  assert.deepEqual(overrides, { watermark: null });
  assert.deepEqual(
    resolveThemeStyle(
      defaultStyle,
      { themeId: "default", overrides: {} },
      theme,
    ).watermark,
    watermark,
  );
  assert.equal(
    resolveThemeStyle(defaultStyle, { themeId: "default", overrides }, theme)
      .watermark,
    undefined,
  );
});

test("the same video background keeps its original position across cues until blackout", () => {
  const { room, item } = fixture();
  const id = "11111111-1111-4111-8111-111111111111";
  item.style = { ...item.style, backgroundMedia: { id, kind: "video" } };
  const first = outputForSlide(room, item, item.slides[0], emptyOutput, 1000);
  const last = outputForSlide(room, item, item.slides[1], first, 3000);
  assert.equal(first.timing?.at, 1000);
  assert.equal(last.timing?.at, 3000);
  assert.equal(last.timing?.backgrounds[id], 1000);
  const blank = blackoutOutput(room, last, { blank: true });
  assert.deepEqual(blank.timing?.backgrounds, {});
  const restart = outputForSlide(room, item, item.slides[0], blank, 8000);
  assert.equal(restart.timing?.backgrounds[id], 8000);
});

test("an isolated display loops locally without gaining control or replaying an old timer", () => {
  const { room, item } = fixture();
  const live = outputForSlide(
    room,
    item,
    item.slides[0],
    emptyOutput,
    Date.now() - 2100,
  );
  const screen = {
    room,
    frame: { live, itemId: item.id, preview: 0, paused: true },
    share: {
      active: false,
      recovered: true,
      session: "screen",
      resources: new Map(),
    },
  } satisfies Remote;
  const next = continueTimeline(screen, "timer", live)!;
  assert.equal(next.frame.live.slideId, "last");
  assert.equal(next.frame.paused, true);
  assert.ok(!next.presenter);
  assert.equal(continueTimeline(next, "timer", live), next);
  const connected = { ...screen, frame: { ...screen.frame, paused: false } };
  assert.equal(continueTimeline(connected, "timer", live), connected);
  const last = outputForSlide(
    room,
    item,
    item.slides[1],
    live,
    Date.now() - 4100,
  );
  assert.equal(
    continueTimeline(
      { ...screen, frame: { ...screen.frame, live: last } },
      "timer",
      last,
    )?.frame.live.slideId,
    "first",
  );
});
test("a disconnected video follows its end action exactly once", () => {
  const { room, item } = fixture();
  item.audioActions = slideAudioActionsInput.parse({
    timing: { slides: { first: { videoEnd: "black" } } },
  });
  item.slides[0].media = { id: crypto.randomUUID(), kind: "video" };
  const live = outputForSlide(room, item, item.slides[0], emptyOutput);
  const screen = {
    room,
    frame: { live, itemId: item.id, preview: 0, paused: true },
    share: {
      active: false,
      recovered: true,
      session: "screen",
      resources: new Map(),
    },
  } satisfies Remote;
  const blank = continueTimeline(screen, "video", live)!;
  assert.equal(blank.frame.live.blank, true);
  assert.equal(continueTimeline(blank, "video", live), blank);
});
