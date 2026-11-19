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
  animate(frames: Keyframe[]) {
    let finish!: () => void;
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const animation = { frames, finish, cancel: finish, finished };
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
  const pending = transition.commit(element(incoming));
  assert.equal(
    outgoing.animations[0].frames[0].transform,
    "translateX(-160px)",
  );
  assert.equal(incoming.animations[0].frames[0].transform, "translateX(640px)");
  outgoing.animations[0].finish();
  incoming.animations[0].finish();
  await pending;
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
