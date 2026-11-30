import { test } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { slideFonts } from "../src/modules/slide-fonts.js";

test("Google fonts list dynamically and resolve available faces from the fixed Google hosts", async () => {
  const app = Fastify();
  const requests: URL[] = [];
  slideFonts(app, async (input, options) => {
    const url = new URL(String(input));
    requests.push(url);
    assert.equal(options?.redirect, "error");
    if (url.hostname === "fonts.google.com")
      return Response.json({
        familyMetadataList: [
          { family: "Test One", fonts: { "400": {}, "700": {}, "700i": {} } },
          { family: "Test Two", fonts: { "400": {} } },
        ],
      });
    if (url.hostname === "fonts.googleapis.com")
      return new Response(
        "@font-face { src: url(https://fonts.gstatic.com/s/test/file.ttf) format('truetype'); }",
      );
    assert.equal(url.hostname, "fonts.gstatic.com");
    return new Response("sample-font-bytes", {
      headers: { "Content-Type": "font/ttf" },
    });
  });
  try {
    assert.deepEqual((await app.inject("/api/slides/fonts/catalog")).json(), [
      "Test One",
      "Test Two",
    ]);
    const font = await app.inject(
      "/api/slides/fonts/face?family=Test+One&weight=800&italic=1",
    );
    assert.equal(font.statusCode, 200);
    assert.equal(font.headers["content-type"], "font/ttf");
    assert.equal(font.body, "sample-font-bytes");
    assert.deepEqual(
      requests.map((url) => url.hostname),
      ["fonts.google.com", "fonts.googleapis.com", "fonts.gstatic.com"],
    );
    assert.equal(
      requests[1].searchParams.get("family"),
      "Test One:ital,wght@1,700",
    );
    assert.equal(
      (
        await app.inject(
          "/api/slides/fonts/face?family=Unknown&weight=400&italic=0",
        )
      ).statusCode,
      404,
    );
    assert.equal(requests.length, 3);
  } finally {
    await app.close();
  }
});

test("invalid upstream font links never trigger a font download", async () => {
  const app = Fastify();
  slideFonts(app, async (input) => {
    const url = new URL(String(input));
    if (url.hostname === "fonts.google.com")
      return Response.json({
        familyMetadataList: [{ family: "Test", fonts: { "400": {} } }],
      });
    assert.equal(url.hostname, "fonts.googleapis.com");
    return new Response(
      "@font-face { src: url(https://example.test/font.ttf); }",
    );
  });
  try {
    const path = "/api/slides/fonts/face?family=Test&weight=400&italic=0";
    for (let i = 0; i < 25; i++)
      assert.equal((await app.inject(path)).statusCode, 502);
  } finally {
    await app.close();
  }
});
