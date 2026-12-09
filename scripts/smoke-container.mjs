import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
const base = process.env.SMOKE_BASE_URL;
const stateFile = process.env.SMOKE_STATE_FILE;
assert.ok(
  base && stateFile,
  "SMOKE_BASE_URL and SMOKE_STATE_FILE are required",
);
let token = "";
async function request(path, options = {}) {
  const response = await fetch(base + path, {
    ...options,
    signal: AbortSignal.timeout(15000),
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
  assert.ok(
    response.ok,
    `${options.method || "GET"} ${path} failed: ${response.status}`,
  );
  return response;
}
const json = async (path, body) =>
  (
    await request(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
  ).json();
const html = await (await request("/")).text();
assert.match(html, /<title>εpsilon<\/title>/u);
assert.deepEqual(await (await request("/api/health")).json(), { status: "ok" });
let state;
if (process.argv.includes("--verify")) {
  state = JSON.parse(await readFile(stateFile, "utf8"));
  token = (
    await json("/api/auth/login", {
      name: state.name,
      password: state.password,
    })
  ).token;
} else {
  const bootstrapped = process.env.SMOKE_ADMIN_PASSWORD;
  assert.equal(
    (await (await request("/api/auth/status")).json()).setup,
    !bootstrapped,
    "Smoke test must use a fresh database or the supplied bootstrap administrator",
  );
  state = {
    name: bootstrapped ? "kubernetes-smoke" : "container-smoke",
    password: randomBytes(24).toString("hex"),
  };
  if (bootstrapped) {
    token = (
      await json("/api/auth/login", {
        name: state.name,
        password: bootstrapped,
      })
    ).token;
    assert.equal(
      (
        await fetch(base + "/api/songs", {
          headers: { Authorization: `Bearer ${token}` },
        })
      ).status,
      403,
    );
    await json("/api/auth/password", {
      currentPassword: bootstrapped,
      newPassword: state.password,
      confirmPassword: state.password,
    });
    token = (await json("/api/auth/login", state)).token;
    const operations = await (await request("/api/operations")).json();
    assert.equal(operations.draining, false);
    assert.ok(operations.memory.rss > 0);
  } else token = (await json("/api/auth/register", state)).token;
  const song = await json("/api/songs", {
    title: "Container persistence check",
  });
  state.songId = song.id;
  const detail = await (await request(`/api/songs/${song.id}`)).json();
  const arrangementId = detail.arrangements[0].id;
  const wav = new Uint8Array(76),
    view = new DataView(wav.buffer);
  const text = (offset, value) =>
    Array.from(value).forEach((c, i) =>
      view.setUint8(offset + i, c.charCodeAt(0)),
    );
  text(0, "RIFF");
  view.setUint32(4, 68, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 48000, true);
  view.setUint32(28, 96000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, 32, true);
  const form = new FormData();
  form.append("file", new Blob([wav], { type: "audio/wav" }), "smoke.wav");
  state.resourceId = (
    await (
      await request(`/api/arrangements/${arrangementId}/resources?kind=stem`, {
        method: "POST",
        body: form,
      })
    ).json()
  ).id;
  await writeFile(stateFile, JSON.stringify(state), { mode: 0o600 });
}
assert.ok(token, "Authentication must return a session token");
const song = await (await request(`/api/songs/${state.songId}`)).json();
assert.equal(song.title, "Container persistence check");
const range = await request(`/api/resources/${state.resourceId}`, {
  headers: { Range: "bytes=0-11" },
});
assert.equal(range.status, 206);
assert.equal(range.headers.get("content-range"), "bytes 0-11/76");
const bytes = new Uint8Array(await range.arrayBuffer());
assert.equal(new TextDecoder().decode(bytes.slice(0, 4)), "RIFF");
assert.equal(bytes.length, 12);
assert.match(
  await (
    await request(`/charts/services/00000000-0000-4000-8000-000000000001`)
  ).text(),
  /<title>εpsilon<\/title>/u,
);
console.log(
  process.argv.includes("--verify")
    ? "Container restart preserved the database, media, authentication and range reads."
    : "Container startup, migrations, authentication, media writes and range reads passed.",
);
