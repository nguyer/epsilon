import { test } from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { defaultStyle, type Room } from "@church/slides-model";
import {
  powerPointSlides,
  powerPointFilename,
} from "../src/slides/powerpoint-model";
import { powerPointDeck } from "../src/slides/powerpoint-deck";
test("service export preserves slide order, blank instrumentals and image layers while removing every video", () => {
  const image = { id: "image", kind: "image" },
    video = { id: "video", kind: "video" };
  const room = {
    items: [
      {
        title: "Welcome",
        style: { ...defaultStyle, backgroundMedia: image },
        slides: [{ id: "one", text: "Welcome", section: "", media: image }],
      },
      { title: "Prayer", style: defaultStyle, slides: [] },
      {
        title: "Song",
        style: {
          ...defaultStyle,
          background: "#ff0000",
          backgroundMedia: video,
        },
        slides: [
          { id: "two", text: "Verse", section: "Verse" },
          { id: "three", text: "", section: "Instrumental", media: image },
        ],
      },
      {
        title: "Video",
        style: { ...defaultStyle, backgroundMedia: image },
        slides: [{ id: "four", text: "", section: "", media: video }],
      },
    ],
  } as unknown as Room;
  const slides = powerPointSlides(room);
  assert.deepEqual(
    slides.map((slide) => slide.text),
    ["Welcome", "Verse", "", ""],
  );
  assert.deepEqual(slides[0].style.backgroundMedia, image);
  assert.deepEqual(slides[0].media, image);
  assert.equal(slides[1].style.background, "#000000");
  assert.equal(slides[1].style.backgroundMedia, undefined);
  assert.deepEqual(
    slides[2].media,
    image,
    "Transparent foreground images remain over black when video is omitted",
  );
  assert.equal(slides[3].media, undefined);
  assert.equal(slides[3].style.backgroundMedia, undefined);
  assert.ok(slides[1].notes.includes("Verse"));
  assert.equal(room.items[1].slides.length, 0);
  assert.equal(
    room.items[2].style.backgroundMedia?.kind,
    "video",
    "Export never changes the service",
  );
  assert.equal(JSON.stringify(slides).includes('"kind":"video"'), false);
});
test("PowerPoint output contains editable native text, separate image layers and speaker notes, with no videos", async () => {
  const deck = powerPointDeck("Sunday service");
  const png =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRZkAAAAASUVORK5CYII=";
  deck.add(
    {
      title: "Welcome",
      text: "Hello everyone",
      notes: "Welcome\nHello everyone",
      style: {
        ...defaultStyle,
        italic: true,
        dropShadow: true,
        textOutline: true,
      },
    },
    { background: { data: png, width: 1, height: 1 } },
  );
  deck.add({
    title: "Song",
    text: "Verse one\nVerse two",
    notes: "Song\nVerse one",
    style: defaultStyle,
  });
  const blob = await deck.blob();
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const slides = Object.keys(zip.files).filter((path) =>
    /^ppt\/slides\/slide\d+\.xml$/.test(path),
  );
  assert.equal(slides.length, 2);
  const first = await zip.file("ppt/slides/slide1.xml")!.async("string");
  const second = await zip.file("ppt/slides/slide2.xml")!.async("string");
  assert.ok(first.includes("Hello everyone") && first.includes("<p:pic>"));
  assert.ok(second.includes("Verse one") && second.includes("Verse two"));
  assert.equal(
    second.includes("<p:pic>"),
    false,
    "Lyrics are not flattened into a screenshot",
  );
  const presentation = await zip.file("ppt/presentation.xml")!.async("string");
  assert.ok(presentation.includes('cx="12192000"'));
  assert.ok(presentation.includes('cy="6858000"'));
  for (const path of slides) {
    const xml = await zip.file(path)!.async("string");
    assert.ok(xml.includes("<p:txBody>"), "Text is a native editable text box");
    assert.ok(xml.includes("CMG Sans"));
    assert.equal(xml.includes("videoFile"), false);
  }
  assert.ok(
    (
      await zip.file("ppt/notesSlides/notesSlide2.xml")!.async("string")
    ).includes("Verse one"),
  );
  assert.equal(
    Object.keys(zip.files).some((path) => /\.(mp4|mov|webm)$/i.test(path)),
    false,
  );
});
test("PowerPoint uses theme margin percentages for the native text box", async () => {
  const deck = powerPointDeck("Sunday service");
  deck.add({
    title: "Welcome",
    text: "Welcome",
    notes: "",
    style: {
      ...defaultStyle,
      textMarginHorizontal: 20,
      textMarginVertical: 10,
    },
  });
  const zip = await JSZip.loadAsync(await (await deck.blob()).arrayBuffer());
  const slide = await zip.file("ppt/slides/slide1.xml")!.async("string");
  assert.match(
    slide,
    /<a:off x="2438400" y="685800"\/><a:ext cx="7315200" cy="5486400"\/>/,
  );
});

test("export filenames preserve service names and remove filesystem-reserved characters", () => {
  assert.equal(
    powerPointFilename("Reunión: Domingo / 10:00"),
    "Reunión- Domingo - 10-00.pptx",
  );
  assert.equal(powerPointFilename("..."), "Service.pptx");
});
