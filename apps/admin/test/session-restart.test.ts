import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultStyle, type Room } from "@church/slides-model";
import { SessionGrants, recoveryWindow } from "../src/slides/local-recovery";
import {
  readRestart,
  saveRestart,
  matchesFrame,
  type Restart,
  restartKey,
} from "../src/slides/session-restart";
import { forgetAccount } from "../src/offline/account";
function store() {
  const values = new Map<string, string>();
  return {
    setItem: (k: string, v: string) => {
      values.set(k, v);
    },
    getItem: (k: string) => values.get(k) ?? null,
    removeItem: (k: string) => {
      values.delete(k);
    },
  };
}
function session(): Restart {
  return {
    user: "user",
    service: "s",
    title: "Test",
    saved: 1000,
    connection: {
      role: "host",
      host: crypto.randomUUID(),
      promoted: false,
      grants: [],
    },
    frame: {
      itemId: "song",
      preview: 1,
      paused: false,
      live: {
        style: defaultStyle,
        itemId: "song",
        slideId: "second",
        text: "Test",
        blank: true,
        countdownAt: 74500,
        automation: { at: 74500, loop: { position: 1, length: 3 } },
        watermark: {
          image: { id: crypto.randomUUID(), kind: "image" },
          opacity: 1,
          size: 10,
          inset: 2,
          corner: "top-left",
        },
      },
    },
  };
}
test("the live frame survives a restart including blackout, overlay and absolute timer deadlines", () => {
  const storage = store(),
    row = session();
  assert.ok(saveRestart(storage, row));
  assert.equal(readRestart(storage, "other", 1080), undefined);
  assert.deepEqual(readRestart(storage, "user", 1100), row);
  const room = { items: [{ id: "song", slides: [{ id: "second" }] }] } as Room;
  assert.ok(matchesFrame(row.frame!, room));
  room.items[0].slides = [];
  assert.ok(!matchesFrame(row.frame!, room));
  assert.equal(readRestart(storage, "user", 1000 + recoveryWindow), undefined);
  assert.equal(storage.getItem(restartKey), null);
});
test("output recovery is account scoped, rejects corrupted tickets and is cleared on logout", () => {
  const storage = store(),
    row = session();
  delete row.frame;
  row.connection = {
    role: "controller",
    ticket: {
      host: crypto.randomUUID(),
      key: "peer",
      token: crypto.randomUUID(),
    },
    output: "audience",
  };
  saveRestart(storage, row);
  assert.deepEqual(readRestart(storage, "user", 1200), row);
  forgetAccount(storage);
  assert.equal(readRestart(storage, "user", 1300), undefined);
  row.connection.ticket.token = "broken";
  saveRestart(storage, row);
  assert.equal(readRestart(storage, "user", 1350), undefined);
});
test("restarting cannot renew expired or revoked device permissions", () => {
  const grants = new SessionGrants();
  const token = grants.issue("screen");
  const revoked = grants.issue("lost");
  grants.revoke(revoked);
  const snapshot = grants.snapshot(Date.now());
  const restored = new SessionGrants();
  restored.restore(snapshot);
  assert.ok(!restored.resume(revoked, "lost"));
  assert.ok(!restored.resume(token, "other"));
  assert.ok(restored.resume(token, "screen"));
  restored.restore(snapshot, Date.now() + recoveryWindow);
  assert.ok(!restored.resume(token, "screen"));
});
