import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect, type Database } from "@church/database";
import { buildApp } from "../src/app.js";
import { sessionCookie } from "../src/modules/people.js";
import { trustedProxies, booleanSetting } from "../src/runtime-config.js";

test("unauthenticated readiness tracks database failure without affecting liveness", async () => {
  process.env.NODE_ENV = "test";
  const directory = await mkdtemp(join(tmpdir(), "hosting-"));
  let unavailable = false;
  const db = {
    execute: async () => {
      if (unavailable) throw new Error("secret database detail");
    },
  } as unknown as Database;
  const app = await buildApp(db, directory);
  try {
    assert.equal((await app.inject("/api/ready")).statusCode, 200);
    unavailable = true;
    const response = await app.inject("/api/ready");
    assert.equal(response.statusCode, 503);
    assert.deepEqual(response.json(), { status: "unavailable" });
    assert.equal((await app.inject("/api/health")).statusCode, 200);
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});
test("pool configuration rejects unsafe limits and accepts defaults", async () => {
  const old = process.env.DATABASE_POOL_MAX;
  try {
    for (const value of [
      "0",
      "-1",
      "1.5",
      "NaN",
      "Infinity",
      "9007199254740992",
      "",
    ]) {
      process.env.DATABASE_POOL_MAX = value;
      assert.throws(() => connect("postgres://unused"), /positive integer/);
    }
    for (const value of [undefined, "1", "5"]) {
      if (value === undefined) delete process.env.DATABASE_POOL_MAX;
      else process.env.DATABASE_POOL_MAX = value;
      await connect("postgres://unused").close();
    }
  } finally {
    if (old === undefined) delete process.env.DATABASE_POOL_MAX;
    else process.env.DATABASE_POOL_MAX = old;
  }
});
test("secure cookies and explicit trusted proxy configuration", () => {
  for (const key of [
    "COOKIE_SECURE",
    "TRUSTED_PROXIES",
    "DISABLE_PUBLIC_REGISTRATION",
  ]) {
    assert.equal(
      process.env[key],
      undefined,
      "test expects clean configuration",
    );
  }
  try {
    assert.equal(trustedProxies(), false);
    assert.ok(
      !sessionCookie("token", new Date(Date.now() + 60000)).includes(
        "; Secure",
      ),
    );
    process.env.COOKIE_SECURE = "true";
    assert.match(sessionCookie("", new Date(0)), /Max-Age=0; Secure$/);
    process.env.COOKIE_SECURE = "yes";
    assert.throws(() => booleanSetting("COOKIE_SECURE"));
    for (const value of [
      "true",
      "1",
      "example.com",
      "10.0.0.0/33",
      "::1/129",
      "10.0.0.1/",
    ]) {
      process.env.TRUSTED_PROXIES = value;
      assert.throws(trustedProxies);
    }
    process.env.TRUSTED_PROXIES = "10.0.0.0/8, ::1";
    assert.deepEqual(trustedProxies(), ["10.0.0.0/8", "::1"]);
  } finally {
    delete process.env.COOKIE_SECURE;
    delete process.env.TRUSTED_PROXIES;
  }
});
test("both public registration routes can be closed before first account", async () => {
  const directory = await mkdtemp(join(tmpdir(), "hosting-"));
  process.env.DISABLE_PUBLIC_REGISTRATION = "true";
  const app = await buildApp({} as Database, directory);
  try {
    for (const url of ["/api/auth/register", "/api/slides/auth/register"])
      assert.equal(
        (
          await app.inject({
            method: "POST",
            url,
            payload: { name: "admin", password: "test-password-long" },
          })
        ).statusCode,
        403,
      );
  } finally {
    await app.close();
    delete process.env.DISABLE_PUBLIC_REGISTRATION;
    await rm(directory, { recursive: true, force: true });
  }
});

test("slow readiness probes share one query and recover after an outage", async () => {
  const { createReadinessCheck } = await import("../src/readiness.js");
  let calls = 0,
    resolve: () => void = () => {};
  const db = {
    execute: () => {
      calls++;
      return new Promise<void>((done) => {
        resolve = done;
      });
    },
  } as unknown as Database;
  const check = createReadinessCheck(db, 20);
  const result = await Promise.allSettled([check(), check()]);
  assert.ok(result.every((r) => r.status === "rejected"));
  assert.equal(calls, 1);
  const recovery = check();
  resolve();
  await recovery;
  const next = check();
  await Promise.resolve();
  resolve();
  await next;
  assert.equal(calls, 2);
});
