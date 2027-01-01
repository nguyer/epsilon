import { test } from "node:test";
import assert from "node:assert/strict";
import {
  defaultStyle,
  lyricLines,
  lyricSlides,
  type Room,
  type DeckItem,
} from "@church/slides-model";
import {
  timedSongs,
  trackBlackout,
  slidePlaybackCue,
  trackCues,
  trackCueAt,
} from "../src/slides/track-cues";
import type { TrackTime } from "../src/slides/track-time";

const time: TrackTime = {
  serviceId: "service",
  itemId: "song2",
  trackId: "multitrack:C",
  arrangementId: "arr",
  musicalKey: "C",
  title: "Test",
  duration: 30000,
  position: 1900,
  at: 10000,
  status: "playing",
};
function makeRoom(linesPerSlide = 2) {
  const { lines } = lyricLines("[C]One\nTwo\nThree\nFour");
  const item = {
    id: "song2",
    kind: "song",
    scheduledKey: "C",
    arrangementId: "arr",
    lines,
    slides: lyricSlides(lines, { ...defaultStyle, linesPerSlide }),
  } as DeckItem;
  return {
    service: { id: "service" },
    items: [{ ...item, id: "song1" }, item],
    trackTimings: [
      {
        arrangementId: "arr",
        musicalKey: "C",
        trackId: "multitrack:C",
        markers: [0, 1, 2, 3, 0].map((line, i) => ({
          ms: i * 1000,
          line,
          text: lines[line].text,
        })),
      },
    ],
  } as Room;
}
test("the host resolves lyrics into current slides including repeated sections and blank lines", () => {
  const room = makeRoom();
  assert.deepEqual(trackCues(room, time), [
    { ms: 0, slideId: "lyrics:0" },
    { ms: 2000, slideId: "lyrics:2" },
    { ms: 4000, slideId: "lyrics:0" },
  ]);
  assert.equal(trackCues(makeRoom(1), time).length, 5);
  const item = room.items[1];
  item.lines[1].boundary = true;
  item.slides = lyricSlides(item.lines, defaultStyle);
  assert.deepEqual(trackCues(room, time), [
    { ms: 0, slideId: "lyrics:0" },
    { ms: 1000, slideId: "lyrics:1" },
    { ms: 4000, slideId: "lyrics:0" },
  ]);
  item.lines[0].text = "Offline edit";
  assert.equal(trackCues(room, time), "changed");
});
test("no cue is taken from another service, arrangement, item, key or mix", () => {
  const room = makeRoom();
  for (const change of [
    { serviceId: "other" },
    { itemId: "other" },
    { arrangementId: "other" },
    { musicalKey: "G" },
  ])
    assert.equal(trackCues(room, { ...time, ...change }), "mismatch");
  assert.equal(trackCues(room, { ...time, trackId: "another-mix" }), "missing");
});
test("the host schedules exact boundaries, skips missed cues and handles seeking either way", () => {
  const cues = trackCues(makeRoom(), time);
  assert.ok(Array.isArray(cues));
  assert.equal(trackCueAt(cues, time, 10015)?.delay, 85);
  assert.equal(trackCueAt(cues, time, 10100)?.cue?.slideId, "lyrics:2");
  assert.equal(
    trackCueAt(cues, { ...time, position: 4500 }, 10030)?.cue?.ms,
    4000,
  );
  assert.equal(trackCueAt(cues, { ...time, position: 100 }, 10030)?.cue?.ms, 0);
  assert.equal(
    trackCueAt(cues, { ...time, position: -50 }, 10000)?.cue,
    undefined,
  );
  assert.equal(trackCueAt(cues, { ...time, position: -50 }, 10000)?.delay, 50);
});
test("pausing holds position and stale, ended, stopped or buffering sources cannot advance", () => {
  const cues = trackCues(makeRoom(), time);
  assert.ok(Array.isArray(cues));
  assert.equal(trackCueAt(cues, time, 12000), undefined);
  for (const status of ["stopped", "ended", "buffering"] as const)
    assert.equal(trackCueAt(cues, { ...time, status }, 10000), undefined);
  assert.deepEqual(trackCueAt(cues, { ...time, status: "paused" }, 15000), {
    cue: cues[0],
    delay: undefined,
  });
  assert.equal(
    trackCueAt(cues, { ...time, status: "paused", position: 3500 }, 15000)?.cue
      ?.ms,
    2000,
  );
});

test("Slides only offers follow for valid matching song timings", () => {
  const room = makeRoom();
  room.items[0].scheduledKey = "D";
  room.items[1].songId = "song";
  const songs = timedSongs(room);
  assert.equal(songs.size, 1);
  assert.equal(songs.get("song2")?.song, "song");
  assert.equal(songs.get("song2")?.tracks.has("other"), false);
  assert.deepEqual(
    songs.get("song2")?.tracks.get(time.trackId),
    trackCues(room, time),
  );
  room.items[1].lines[0].text = "changed";
  assert.equal(timedSongs(room).size, 0);
  assert.equal(timedSongs(null).size, 0);
});
test("Slides uses the playing clock, follows seeks and holds during pauses and scheduled starts", () => {
  const cues = timedSongs(makeRoom()).get("song2")!.tracks.get(time.trackId)!;
  const playing = {
    at: 10000,
    token: "a",
    item: "song2",
    index: 0,
    playing: true,
    position: 1.9,
    fading: false,
  };
  assert.equal(slidePlaybackCue(cues, playing, 10000)?.delay, 100);
  assert.equal(
    slidePlaybackCue(cues, playing, 10100)?.cue?.slideId,
    "lyrics:2",
  );
  assert.equal(
    slidePlaybackCue(cues, { ...playing, position: 0.5 }, 10000)?.cue?.slideId,
    "lyrics:0",
  );
  assert.equal(
    slidePlaybackCue(cues, { ...playing, scheduledFrom: 2 }, 10000),
    undefined,
  );
  assert.equal(
    slidePlaybackCue(cues, { ...playing, playing: false }, 10000),
    undefined,
  );
  assert.equal(
    slidePlaybackCue(cues, { ...playing, fading: true }, 10000),
    undefined,
  );
  assert.equal(slidePlaybackCue(cues, playing, 12000), undefined);
});

test("a timed track can reveal a pre-existing blackout but respects Black Screen during playback", () => {
  const blocked = trackBlackout();
  assert.equal(blocked(undefined, true), true);
  assert.equal(blocked("song", true), false);
  assert.equal(blocked("song", true), false); // still waiting for the first marker
  assert.equal(blocked("song", false), false);
  assert.equal(blocked("song", true), true);
  assert.equal(blocked("song", true), true);
  assert.equal(blocked("next", true), false);
  assert.equal(blocked("next", false), false);
  assert.equal(blocked(undefined, true), true);
  assert.equal(blocked("next", true), false);
});
