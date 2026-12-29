import assert from "node:assert/strict";
import { test } from "node:test";
import { DeviceTrust, verifyDevice } from "../src/slides/local-trust";

test("returning peers prove identity for this session and role, scoped to the local user", async () => {
  const map = new Map<string, string>();
  const store = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
  const host = new DeviceTrust(store, "presenter", "Windows");
  const phone = new DeviceTrust(
    store,
    "controller",
    "Android",
    "Alex Kim",
    "phone",
  );
  const first = await phone.prove("initial", false, false);
  assert.ok(await verifyDevice(first, "initial", false));
  assert.ok(!(await verifyDevice(first, "initial", true)));
  assert.ok(!(await verifyDevice(first, "second", false)));
  assert.ok(!(await verifyDevice({ ...first, known: true }, "initial", false)));
  assert.equal(first.kind, "phone");
  assert.equal(first.displayName, "Alex Kim");
  const saved = {
    key: first.key,
    name: first.name,
    kind: first.kind,
    displayName: first.displayName,
  };
  host.remember(saved);
  const presenter = new DeviceTrust(store, "presenter", "Windows");
  assert.equal(presenter.host, host.host);
  assert.deepEqual(presenter.devices, [saved]);
  const returning = await new DeviceTrust(store, "controller", "Phone").prove(
    "second",
    false,
    true,
  );
  assert.equal(returning.key, presenter.devices[0].key);
  assert.ok(await verifyDevice(returning, "second", false));
  const other = await host.prove("second", false, true);
  assert.ok(
    !(await verifyDevice({ ...other, key: first.key }, "second", false)),
  );
  assert.deepEqual(phone.devices, []);
  presenter.forget(saved);
  assert.deepEqual(host.devices, []);
});

test("offline rights belong to a proved device, expire, and cannot cross servers", async () => {
  const { generateKeyPairSync } = await import("node:crypto");
  const { deviceCredential } =
    await import("../../api/src/modules/collaboration");
  const pem = () =>
    generateKeyPairSync("ec", { namedCurve: "prime256v1" })
      .privateKey.export({ type: "pkcs8", format: "pem" })
      .toString();
  const issuer = pem();
  const map = new Map<string, string>();
  const storage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
  const a = new DeviceTrust(storage, "one", "Host"),
    b = new DeviceTrust(storage, "two", "Controller");
  const user = { userType: "User", appAccess: ["songs"] };
  await a.refreshCredential(async (device) =>
    deviceCredential(issuer, device, user),
  );
  await b.refreshCredential(async (device) =>
    deviceCredential(issuer, device, user),
  );
  const proof = await b.prove("session", false, false);
  const rights = await a.permissions(proof);
  assert.equal(rights?.songs, true);
  assert.equal(rights?.plans, false);
  assert.equal(await a.permissions({ ...proof, key: "other" }), undefined);
  assert.equal(
    await a.permissions({
      ...proof,
      credential: {
        ...proof.credential!,
        claims: proof.credential!.claims.replace("false", "true"),
      },
    }),
    undefined,
  );
  await b.refreshCredential(async (device) =>
    deviceCredential(issuer, device, user, 0),
  );
  assert.equal(
    await a.permissions(await b.prove("session", false, false)),
    undefined,
  );
  await b.refreshCredential(async (device) =>
    deviceCredential(pem(), device, user),
  );
  assert.equal(
    await a.permissions(await b.prove("session", false, false)),
    undefined,
  );
});
