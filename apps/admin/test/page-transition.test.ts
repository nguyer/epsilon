import { test } from "node:test";
import assert from "node:assert/strict";
import { PageTransition } from "../src/musician/page-transition";
class Surface {
  style = {};
  children: Surface[] = [];
  classes = new Set<string>();
  classList = {
    add: (value: string) => this.classes.add(value),
    remove: (value: string) => this.classes.delete(value),
  };
  animations: {
    frames: Keyframe[];
    options: KeyframeAnimationOptions;
    finish: () => void;
    cancel: () => void;
    finished: Promise<void>;
  }[] = [];
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 800, height: 600 };
  }
  cloneNode() {
    return new Surface();
  }
  querySelectorAll() {
    return [];
  }
  replaceChildren(...children: Surface[]) {
    this.children = children;
  }
  animate(frames: Keyframe[], options: KeyframeAnimationOptions) {
    let finish!: () => void;
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const animation = { frames, options, finish, cancel: finish, finished };
    this.animations.push(animation);
    return animation;
  }
}
const element = (surface: Surface) => surface as unknown as HTMLDivElement;
test("page transitions retain the old page until commit, slide in swipe direction and reject overlapping turns", async () => {
  for (const direction of [1, -1]) {
    const transition = new PageTransition(),
      host = new Surface(),
      old = new Surface(),
      incoming = new Surface();
    transition.attach(element(host));
    assert.ok(transition.begin(element(old), direction));
    assert.ok(transition.running);
    assert.equal(host.children.length, 1);
    assert.equal(transition.begin(element(old), direction), false);
    assert.equal(
      incoming.animations.length,
      0,
      "No animation before the destination page is ready",
    );
    assert.ok(
      host.classes.has("active"),
      "Loading cover stays in place until the destination is ready",
    );
    const copy = host.children[0],
      pending = transition.commit(element(incoming));
    assert.equal(
      host.classes.has("active"),
      false,
      "The cover is transparent during motion so incoming content remains visible",
    );
    assert.deepEqual(copy.animations[0].frames, [
      { transform: "translateX(0)" },
      { transform: `translateX(${-direction * 800}px)` },
    ]);
    assert.deepEqual(incoming.animations[0].frames, [
      { transform: `translateX(${direction * 800}px)` },
      { transform: "translateX(0)" },
    ]);
    copy.animations[0].finish();
    incoming.animations[0].finish();
    await pending;
    assert.equal(transition.running, false);
    assert.equal(host.children.length, 0);
    assert.equal(host.classes.has("active"), false);
  }
});
test("cancelling navigation restores the reader and stale animation completion cannot clear a new turn", async () => {
  const transition = new PageTransition(),
    host = new Surface(),
    paper = new Surface(),
    incoming = new Surface();
  transition.attach(element(host));
  transition.begin(element(paper), 1);
  const pending = transition.commit(element(incoming));
  transition.cancel();
  assert.equal(transition.running, false);
  transition.begin(element(paper), -1);
  const copy = host.children[0];
  await pending;
  assert.equal(transition.running, true);
  assert.equal(host.children[0], copy);
  transition.attach(null);
  assert.equal(transition.running, false);
  assert.equal(host.children.length, 0);
});
test("page turns remain available without browser animation support", () => {
  const transition = new PageTransition(),
    host = new Surface(),
    paper = new Surface();
  transition.attach(element(host));
  Object.defineProperty(paper, "animate", { value: undefined });
  assert.ok(transition.begin(element(paper), 1));
  assert.equal(transition.running, false);
  assert.equal(host.children.length, 0);
});

test("dragged pages and their previews follow the finger and finish from the released position", async () => {
  const transition = new PageTransition(),
    host = new Surface(),
    paper = new Surface(),
    preview = new Surface(),
    incoming = new Surface();
  transition.attach(element(host));
  assert.ok(transition.startDrag(element(paper), 1));
  const outgoing = host.children[0];
  transition.dragTo(-160, 1, true);
  transition.showPreview(element(preview));
  assert.equal(
    (outgoing.style as { transform: string }).transform,
    "translateX(-160px)",
  );
  assert.equal(
    (host.children[0].style as { transform: string }).transform,
    "translateX(640px)",
  );
  await transition.commit(element(incoming));
  assert.equal(
    incoming.animations.length,
    0,
    "Do not complete the turn while the finger is down",
  );
  transition.finishDrag();
  const incomingSnapshot = host.children[0];
  const pending = transition.commit(element(incoming));
  assert.equal(
    outgoing.animations[0].frames[0].transform,
    "translateX(-160px)",
  );
  assert.equal(
    incomingSnapshot.animations[0].frames[0].transform,
    "translateX(640px)",
  );
  const idle = transition.whenIdle(new AbortController().signal);
  outgoing.animations[0].finish();
  incomingSnapshot.animations[0].finish();
  await pending;
  await idle;
  assert.equal(transition.running, false);
});
test("incomplete drags spring back and book edges resist without turning", async () => {
  const transition = new PageTransition(),
    host = new Surface(),
    paper = new Surface();
  transition.attach(element(host));
  transition.startDrag(element(paper), -1);
  const outgoing = host.children[0];
  transition.dragTo(100, -1, false);
  assert.equal(
    (outgoing.style as { transform: string }).transform,
    "translateX(20px)",
  );
  const pending = transition.snapBack();
  assert.deepEqual(outgoing.animations[0].frames, [
    { transform: "translateX(20px)" },
    { transform: "translateX(0)" },
  ]);
  outgoing.animations[0].finish();
  await pending;
  assert.equal(transition.running, false);
  assert.equal(host.children.length, 0);
});
test("reversing a drag removes the old direction preview", () => {
  const transition = new PageTransition(),
    host = new Surface(),
    paper = new Surface(),
    preview = new Surface();
  transition.attach(element(host));
  transition.startDrag(element(paper), 1);
  transition.showPreview(element(preview));
  assert.equal(host.children.length, 2);
  transition.dragTo(40, -1, true);
  assert.equal(host.children.length, 1);
  assert.equal(
    (host.children[0].style as { transform: string }).transform,
    "translateX(40px)",
  );
  transition.cancel();
});

test("song-boundary motion starts on release before the destination or audio is ready", async () => {
  const transition = new PageTransition(),
    host = new Surface(),
    old = new Surface(),
    neighbor = new Surface(),
    incoming = new Surface();
  transition.attach(element(host));
  transition.startDrag(element(old), 1);
  transition.dragTo(-240, 1, true);
  transition.showPreview(element(neighbor));
  const preview = host.children[0],
    outgoing = host.children[1];
  let audioReady = false;
  const idle = transition.whenIdle(new AbortController().signal).then(() => {
    audioReady = true;
  });
  transition.finishDrag();
  assert.equal(
    preview.animations.length,
    1,
    "Motion begins without waiting for destination rendering",
  );
  assert.equal(preview.animations[0].frames[0].transform, "translateX(560px)");
  assert.ok(
    Math.abs(Number(preview.animations[0].options.duration) - 532) < 1e-9,
  );
  assert.equal(preview.animations[0].options.easing, "cubic-bezier(.4,0,.2,1)");
  outgoing.animations[0].finish();
  preview.animations[0].finish();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  assert.ok(
    transition.running,
    "Keep the settled snapshot until the real page is ready",
  );
  assert.equal(audioReady, false);
  await transition.commit(element(incoming));
  await idle;
  assert.equal(transition.running, false);
  assert.equal(audioReady, true);
});
test("cancelling a turn releases waiting audio and aborted audio waiters are removed", async () => {
  const transition = new PageTransition(),
    host = new Surface(),
    old = new Surface();
  transition.attach(element(host));
  transition.begin(element(old), 1);
  const abort = new AbortController();
  const waiting = transition.whenIdle(abort.signal);
  abort.abort();
  await assert.rejects(waiting);
  const next = transition.whenIdle(new AbortController().signal);
  transition.cancel();
  await next;
});

test("a second swipe takes over a ready destination during motion without releasing audio or stale cleanup", async () => {
  for (const direction of [1, -1]) {
    const transition = new PageTransition(),
      host = new Surface(),
      first = new Surface(),
      second = new Surface(),
      third = new Surface();
    transition.attach(element(host));
    transition.begin(element(first), 1);
    const oldCompletion = transition.commit(element(second));
    let audioReady = false;
    const idle = transition.whenIdle(new AbortController().signal).then(() => {
      audioReady = true;
    });
    assert.ok(
      transition.startDrag(element(second), direction),
      "A follow-up gesture is accepted before the old animation finishes",
    );
    const newCopy = host.children[0];
    transition.dragTo(direction * -100, direction, true);
    await oldCompletion;
    assert.equal(
      host.children[0],
      newCopy,
      "Old completion cannot remove the new gesture",
    );
    assert.equal(
      audioReady,
      false,
      "Audio stays deferred throughout chained gestures",
    );
    transition.finishDrag();
    const completion = transition.commit(element(third));
    newCopy.animations[0].finish();
    third.animations[0].finish();
    await completion;
    await idle;
    assert.equal(transition.running, false);
    assert.equal(audioReady, true);
  }
});
test("a pending song destination and an active finger drag cannot be interrupted", () => {
  const transition = new PageTransition(),
    host = new Surface(),
    first = new Surface(),
    next = new Surface();
  transition.attach(element(host));
  transition.begin(element(first), 1);
  assert.equal(transition.startDrag(element(next), 1), false);
  transition.cancel();
  transition.startDrag(element(first), 1);
  assert.equal(transition.startDrag(element(next), -1), false);
  transition.cancel();
});

test("a new swipe can also interrupt a cancelled gesture's return animation", async () => {
  const transition = new PageTransition(),
    host = new Surface(),
    page = new Surface();
  transition.attach(element(host));
  transition.startDrag(element(page), 1);
  transition.dragTo(-30, 1, true);
  const bounce = transition.snapBack();
  assert.ok(transition.startDrag(element(page), -1));
  const current = host.children[0];
  await bounce;
  assert.equal(host.children[0], current);
  assert.ok(transition.running);
  transition.cancel();
});
