import { test } from "node:test";
import assert from "node:assert/strict";
import {
  VideoControl,
  videoControl,
  wireVideo,
  positionAt,
} from "../src/slides/video-control";
import { hasSoundtrack } from "../src/slides/video-audio";

test("video controls reject stale, invalid and out of bounds commands and relay once", () => {
  const v = new VideoControl();
  v.report({ duration: 42, id: 22, position: 3, audio: true, playing: true });
  let relays = 0;
  v.publish.add(() => relays++);
  v.command(21, true, 0);
  v.command(22, true, 44);
  v.command(22, false, NaN);
  assert.equal(relays, 0);
  v.command(22, false, 12);
  assert.equal(relays, 1);
  const pause = v.last(22)!;
  assert.equal(positionAt(pause, pause.at + 3000), 12);
  v.command(22, true, 12);
  const resume = v.last(22)!;
  assert.equal(positionAt(resume, resume.at + 3000), 15);
  assert.equal(v.last(21), undefined);
  v.request = (m) => assert.equal(m.seconds, 6);
  v.command(22, true, 6);
  assert.equal(relays, 2);
});

test("video preview follows pause, seek, resume, stop and a late mount", () => {
  const node = Object.assign(new EventTarget(), {
    readyState: 3,
    paused: false,
    duration: 30,
    currentTime: 3,
    ended: false,
    pause() {
      this.paused = true;
    },
    async play() {
      this.paused = false;
    },
  });
  const attach = () =>
    wireVideo(node as unknown as HTMLVideoElement, 92, () => assert.fail());
  const player = attach();
  videoControl.command(92, false, 7);
  assert.equal(node.currentTime, 7);
  assert.ok(node.paused);
  player.close();
  node.currentTime = 0;
  const next = attach();
  assert.ok(next.restore());
  assert.equal(node.currentTime, 7);
  videoControl.command(92, true, 3);
  assert.ok(!node.paused && node.currentTime >= 3);
  videoControl.command(92, false, 0);
  assert.equal(node.currentTime, 0);
  assert.ok(node.paused);
  next.close();
});

test("soundtrack detection skips video data and distinguishes silent and audio tracks", async () => {
  const box = (type: string, ...parts: BlobPart[]) => {
    const size = new Uint8Array(4);
    new DataView(size.buffer).setUint32(0, 8 + new Blob(parts).size);
    return new Blob([size, type, ...parts]);
  };
  const track = (kind: string) =>
    box("trak", box("mdia", box("hdlr", new Uint8Array(8), kind)));
  const file = (...tracks: Blob[]) =>
    new Blob([box("mdat", "soun"), box("moov", ...tracks)], {
      type: "video/quicktime",
    });
  assert.equal(await hasSoundtrack(file(track("vide"))), false);
  assert.equal(await hasSoundtrack(file(track("vide"), track("soun"))), true);
});

test("WebM audio comes from track declarations, not matching bytes in a cluster", async () => {
  const movie = (type: number) =>
    new Blob(
      [
        new Uint8Array([
          0x18,
          0x53,
          0x80,
          0x67,
          0xff,
          0x16,
          0x54,
          0xae,
          0x6b,
          0x85,
          0xae,
          0x83,
          0x83,
          0x81,
          type,
          0x1f,
          0x43,
          0xb6,
          0x75,
          0x83,
          0x83,
          0x81,
          2,
        ]),
      ],
      { type: "video/webm" },
    );
  assert.equal(await hasSoundtrack(movie(1)), false);
  assert.equal(await hasSoundtrack(movie(2)), true);
});

test("shared play, seek and replay wait for the popout and both phones at one position", async () => {
  const host = new VideoControl();
  host.report({
    duration: 90,
    id: 42,
    position: 5,
    playing: true,
    audio: true,
  });
  const outputs = [new VideoControl(), new VideoControl(), new VideoControl()];
  for (const output of outputs) {
    host.watch(output, () => true);
    host.publish.add((m) => output.apply(m, false));
    output.players.add((m) => {
      if (m.prepare) output.expect(m.prepare, output);
    });
    output.prepared.add((seq) => host.ready(seq, output));
  }
  const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
  for (const target of [5, 33.25, 0]) {
    host.command(42, true, target);
    const sequence = host.last(42)!.prepare!;
    for (const output of outputs.slice(0, 2)) output.ready(sequence, output);
    await tick();
    assert.equal(host.last(42)!.playing, false);
    outputs[2].ready(sequence, outputs[2]);
    const now = Date.now();
    await tick();
    for (const output of outputs) {
      const release = output.last(42)!;
      assert.equal(release.resume, sequence);
      assert.equal(release.seconds, target);
      assert.ok(release.playing && release.at >= now + 300);
      assert.equal(release.at, host.last(42)!.at);
    }
  }
});
test("a superseded seek cannot restart playback after a pause", async () => {
  const v = new VideoControl(),
    device = {};
  v.report({ duration: 60, id: 5, position: 10, playing: true, audio: true });
  v.watch(device, () => true);
  v.command(5, true, 20);
  const first = v.last(5)!.prepare!;
  v.command(5, true, 30);
  const second = v.last(5)!.prepare!;
  assert.notEqual(first, second);
  v.ready(first, device);
  await Promise.resolve();
  assert.equal(v.last(5)?.prepare, second);
  v.ready(second, device);
  v.command(5, false, 30);
  await Promise.resolve();
  assert.equal(v.last(5)?.playing, false);
  assert.equal(v.last(5)?.prepare, undefined);
});
