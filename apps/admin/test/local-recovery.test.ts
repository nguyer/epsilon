import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SessionGrants,
  recoveryWindow,
  watchPeer,
} from "../src/slides/local-recovery";
import { discovery } from "../src/slides/discovery";
import type { Signal } from "../src/slides/local-link";

test("one-time approvals only resume for the verified controller and current host session", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const grants = new SessionGrants();
  const phone = grants.issue("phone");
  const tablet = grants.issue("tablet");
  grants.suspend(phone);
  assert.equal(grants.resume(phone, "tablet"), false);
  t.mock.timers.tick(recoveryWindow - 1);
  assert.ok(grants.resume(phone, "phone"));
  t.mock.timers.tick(recoveryWindow);
  assert.ok(grants.resume(phone, "phone"));
  grants.suspend(phone);
  t.mock.timers.tick(recoveryWindow);
  assert.equal(grants.resume(phone, "phone"), false);
  assert.ok(grants.resume(tablet, "tablet"));
  grants.revoke(tablet);
  assert.equal(grants.resume(tablet, "tablet"), false);
  const replacement = grants.issue("tablet");
  grants.clear();
  assert.equal(grants.resume(replacement, "tablet"), false);
});
test("peer checks allow a response after wake, detect a silent channel and stop after cleanup", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const events = new EventTarget();
  let probes = 0,
    losses = 0;
  const monitor = watchPeer(
    () => probes++,
    () => losses++,
    events,
  );
  t.mock.timers.tick(5000);
  assert.equal(probes, 1);
  monitor.answered();
  t.mock.timers.tick(5000);
  t.mock.timers.tick(14000);
  events.dispatchEvent(new Event("online"));
  t.mock.timers.tick(2000);
  assert.equal(losses, 0);
  t.mock.timers.tick(13000);
  assert.equal(losses, 1);
  monitor.close();
  const last = probes;
  events.dispatchEvent(new Event("online"));
  t.mock.timers.tick(30000);
  assert.equal(probes, last);
  assert.equal(losses, 1);
});
test("a native host re-advertises after LAN loss without a server and stops on request", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let emit!: (event: Signal) => void;
  const sent: Signal[] = [],
    received: Signal[] = [];
  const link = discovery(
    {
      send: async (e) => sent.push(e),
      subscribe(fn) {
        emit = fn;
        return () => {};
      },
    },
    () => {
      throw Error("offline");
    },
    () => undefined,
  );
  const off = link.subscribe((e) => received.push(e));
  const request = { action: "host", value: "booth", title: "Sunday" };
  await link.send(request);
  emit({ action: "hosting", value: "booth" });
  emit({ action: "failed" });
  t.mock.timers.tick(4000);
  assert.deepEqual(sent, [request, request]);
  assert.deepEqual(received, [{ action: "hosting", value: "booth" }]);
  emit({ action: "failed" });
  await link.send({ action: "stop" });
  t.mock.timers.tick(6000);
  assert.deepEqual(sent, [request, request, { action: "stop" }]);
  off();
});
