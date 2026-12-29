import { test } from "node:test";
import assert from "node:assert/strict";
import {
  armedBackup,
  designate,
  invitations,
  validTicket,
  validStandby,
} from "../src/slides/handoff";
import { SessionGrants } from "../src/slides/local-recovery";

test("handoff tickets pin the successor, follow the approved roster and cannot authorize another device", () => {
  const backup = designate("tablet", false);
  const devices = ["tablet", "phone", "screen"].map((id) => ({
    id,
    device: { key: id + "-key" },
  }));
  const first = invitations(backup, devices)!;
  assert.ok(validStandby(first.standby));
  assert.ok(validTicket(first.owner));
  assert.equal(first.tickets.has("tablet"), false);
  const phone = first.tickets.get("phone")!;
  assert.equal(phone.key, "tablet-key");
  assert.equal(phone.host, backup.host);
  assert.notEqual(phone.token, first.owner.token);
  assert.notEqual(phone.token, first.tickets.get("screen")!.token);
  const revised = invitations(backup, devices.slice(0, 2))!;
  assert.deepEqual(revised.tickets.get("phone"), phone);
  const grants = new SessionGrants();
  for (const entry of revised.standby.admissions) grants.admit(entry);
  assert.equal(
    grants.resume(first.tickets.get("screen")!.token, "screen-key"),
    false,
  );
  assert.equal(grants.resume(phone.token, "other-key"), false);
  assert.equal(grants.resume(phone.token, "phone-key"), true);
  assert.equal(invitations(backup, devices.slice(1)), undefined);
  grants.clear();
  assert.equal(grants.resume(phone.token, "phone-key"), false);
});
test("a replacement gets a distinct route and rejects malformed transfer details", () => {
  const first = designate("host", true);
  const second = designate("host", true);
  assert.notEqual(first.host, second.host);
  assert.equal(
    validStandby({
      host: first.host,
      admissions: Array(9).fill({ key: "a", token: first.owner }),
      offer: true,
    }),
    false,
  );
  assert.equal(
    validTicket({ host: "bad", token: first.owner, key: "test" }),
    false,
  );
});

test("automatic takeover needs a designated backup with the current verified presentation", () => {
  const manifest = crypto.randomUUID();
  const standby = {
    host: crypto.randomUUID(),
    admissions: [],
    offer: false,
    manifest,
  };
  assert.equal(armedBackup(standby, manifest, manifest), true);
  assert.equal(armedBackup(undefined, manifest, manifest), false);
  assert.equal(
    armedBackup({ ...standby, offer: true }, manifest, manifest),
    false,
  );
  assert.equal(armedBackup(standby, manifest, undefined), false);
  assert.equal(armedBackup(standby, crypto.randomUUID(), manifest), false);
  assert.equal(
    armedBackup({ ...standby, manifest: undefined }, undefined, undefined),
    false,
  );
  assert.equal(validStandby({ ...standby, manifest: "bad" }), false);
});
