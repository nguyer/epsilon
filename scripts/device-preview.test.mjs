import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import { createDevicePreview } from "./device-preview.mjs";
test("device preview rejects clients outside the configured local subnet", async () => {
  const server = createDevicePreview({
    allowedSubnet: "192.168.0.0/24",
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    assert.equal(
      (await fetch(`http://127.0.0.1:${server.address().port}/`)).status,
      403,
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
test("device preview forwards shared authentication and blocks all library writes", async () => {
  const upstream = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    res.setHeader("Content-Type", "application/json");
    if (req.url.startsWith("/api/auth/"))
      res.setHeader(
        "Set-Cookie",
        "church_session=test-token; HttpOnly; SameSite=Strict; Path=/",
      );
    res.end(
      JSON.stringify({
        path: req.url,
        method: req.method,
        cookie: req.headers.cookie ?? null,
        authorization: req.headers.authorization ?? null,
        body,
      }),
    );
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const server = createDevicePreview({
    upstream: `http://127.0.0.1:${upstream.address().port}`,
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await fetch(url + "/api/songs")).status, 200);
    const headers = { cookie: "church_device_access=obsolete" };
    assert.deepEqual(
      await (await fetch(url + "/api/runtime", { headers })).json(),
      { readOnly: true },
    );
    const read = await fetch(url + "/api/songs", { headers });
    assert.equal(read.status, 200);
    assert.equal((await fetch(url + "/api/services", { headers })).status, 200);
    assert.equal(
      (
        await fetch(
          url + "/api/services/00000000-0000-4000-8000-000000000001",
          { headers },
        )
      ).status,
      200,
    );
    assert.equal(
      (await fetch(url + "/api/services", { method: "POST", headers })).status,
      403,
    );

    const slideWrite = await fetch(
      url + "/api/slides/services/00000000-0000-4000-8000-000000000001/live",
      {
        method: "PUT",
        headers: {
          authorization: "Bearer test-slide-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({ revision: 0, blank: true }),
      },
    );
    assert.equal(slideWrite.status, 200);
    const writeResult = await slideWrite.json();
    assert.equal(writeResult.authorization, "Bearer test-slide-token");
    assert.equal(JSON.parse(writeResult.body).blank, true);
    for (const [method, path] of [
      ["POST", "plan-items"],
      ["PUT", "plan-order"],
      ["DELETE", "plan-items/00000000-0000-4000-8000-000000000002"],
    ]) {
      const response = await fetch(
        url +
          "/api/slides/services/00000000-0000-4000-8000-000000000001/" +
          path,
        {
          method,
          headers: {
            authorization: "Bearer scoped-token",
            "content-type": "application/json",
          },
          body: JSON.stringify({ revision: 1 }),
        },
      );
      assert.equal(response.status, 200);
      assert.equal(
        (await response.json()).authorization,
        "Bearer scoped-token",
      );
    }
    const mediaWrite = await fetch(
      url + "/api/media/assets?folderId=00000000-0000-4000-8000-000000000001",
      {
        method: "POST",
        headers: {
          authorization: "Bearer media-token",
          "content-type": "multipart/form-data; boundary=fixture",
        },
        body: "--fixture--",
      },
    );
    assert.equal(mediaWrite.status, 200);
    assert.equal((await mediaWrite.json()).authorization, "Bearer media-token");
    const themeWrite = await fetch(
      url + "/api/slides/themes/00000000-0000-4000-8000-000000000001",
      {
        method: "PUT",
        headers: {
          authorization: "Bearer scoped-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({ revision: 1 }),
      },
    );
    assert.equal(themeWrite.status, 200);
    assert.equal(
      (await themeWrite.json()).authorization,
      "Bearer scoped-token",
    );
    const libraryRead = await (
      await fetch(url + "/api/songs", {
        headers: { authorization: "Bearer test-slide-token" },
      })
    ).json();
    assert.equal(libraryRead.authorization, "Bearer test-slide-token");
    const login = await fetch(url + "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "admin", password: "test-password" }),
    });
    assert.equal(login.status, 200);
    assert.ok(login.headers.get("set-cookie").startsWith("church_session="));
    const me = await (
      await fetch(url + "/api/auth/me", {
        headers: {
          cookie: "church_session=test-token; unrelated=do-not-forward",
        },
      })
    ).json();
    assert.equal(me.cookie, "church_session=test-token");

    assert.equal((await read.json()).cookie, null);
    for (const method of ["POST", "PUT", "PATCH", "DELETE"])
      assert.equal(
        (await fetch(url + "/api/songs", { method, headers })).status,
        403,
      );
    for (const path of [
      "/sw.js",
      "/index.html",
      "/api/chart-preferences/services/00000000-0000-4000-8000-000000000001",
      "/assets/pdf.worker-test.mjs",
      "/assets/pdfjs/standard_fonts/LiberationSans-Regular.ttf",
      "/assets/pdfjs/cmaps/Roman.bcmap",
      "/assets/pdfjs/wasm/openjpeg.wasm",
      "/assets/pdfjs/iccs/CGATS001Compat-v2-micro.icc",
    ])
      assert.equal((await fetch(url + path)).status, 200);
    for (const path of [
      "/assets/pdfjs/private/file.txt",
      "/assets/pdfjs/wasm/nested/file.wasm",
    ])
      assert.equal((await fetch(url + path)).status, 404);
    for (const page of [
      "/admin",
      "/people",
      "/media",
      "/settings",
      "/account",
      "/charts/settings",
      "/plans/services/00000000-0000-4000-8000-000000000001",
      "/charts/services/00000000-0000-4000-8000-000000000001?page=2",
      "/songs",
      "/planning",
      "/music-stand",
      "/slides/settings",
      "/slides/themes",
      "/slides/themes/00000000-0000-4000-8000-000000000001",
      "/slides/services/00000000-0000-4000-8000-000000000001/confidence",
      "/slides/services/00000000-0000-4000-8000-000000000001?slide=2",
      "/slides/services/00000000-0000-4000-8000-000000000001/audience",
    ])
      assert.equal((await fetch(url + page, { headers })).status, 200);
    assert.equal((await fetch(url + "/private", { headers })).status, 404);
    const badHostStatus = await new Promise((resolve, reject) => {
      const request = http.get(
        url + "/api/songs",
        { headers: { ...headers, Host: "malicious.example" } },
        (response) => {
          response.resume();
          resolve(response.statusCode);
        },
      );
      request.on("error", reject);
    });
    assert.equal(badHostStatus, 403);
  } finally {
    await Promise.all([
      new Promise((resolve) => server.close(resolve)),
      new Promise((resolve) => upstream.close(resolve)),
    ]);
  }
});

test("device media reads preserve video ranges and immutable caching", async () => {
  const upstream = http.createServer((req, res) => {
    res.writeHead(206, {
      "Content-Type": "video/mp4",
      "Cache-Control": "public, max-age=31536000, immutable",
      "Content-Range": "bytes 0-3/20",
      "Accept-Ranges": "bytes",
      "Content-Security-Policy": "sandbox; default-src 'none'",
    });
    res.end(req.headers.range === "bytes=0-3" ? "ftyp" : "fail");
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const server = createDevicePreview({
    upstream: `http://127.0.0.1:${upstream.address().port}`,
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/api/media/assets/00000000-0000-4000-8000-000000000001/content`,
      { headers: { Range: "bytes=0-3" } },
    );
    assert.equal(response.status, 206);
    assert.match(response.headers.get("cache-control"), /immutable/);
    assert.equal(response.headers.get("content-range"), "bytes 0-3/20");
    assert.equal(
      response.headers.get("content-security-policy"),
      "sandbox; default-src 'none'",
    );
    assert.equal(await response.text(), "ftyp");
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => upstream.close(resolve));
  }
});
