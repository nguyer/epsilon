import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

test("presentation cache downloads once, serves video ranges, and expires unused media and fonts", async () => {
  const origin = "https://epsilon.test";
  const path = "/api/media/assets/11111111-1111-4111-8111-111111111111/content";
  const font = "/assets/barlow-latin-500-normal-test.woff2";
  const handlers = new Map<string, (event: any) => void>();
  const records = new Map<string, Map<string, Response>>();
  const network: string[] = [];
  let now = Date.now();
  const key = (value: string) => new URL(value, origin).href;
  const source = readFileSync(
    new URL("../src/offline/slides-cache-worker.js", import.meta.url),
    "utf8",
  );
  runInNewContext(
    source.replace("__EPSILON_SLIDE_FONTS__", JSON.stringify([font])),
    {
      self: {
        location: { origin },
        clients: {
          matchAll: async () => [{ id: "controller" }, { id: "audience" }],
        },
        addEventListener: (event: string, handler: (event: any) => void) =>
          handlers.set(event, handler),
      },
      caches: {
        async open(name: string) {
          const data = records.get(name) ?? new Map<string, Response>();
          records.set(name, data);
          return {
            keys: async () => [...data.keys()],
            match: async (input: string) => data.get(key(input))?.clone(),
            delete: async (input: string) => data.delete(key(input)),
            put: async (input: string, response: Response) => {
              data.set(
                key(input),
                new Response(await response.arrayBuffer(), {
                  headers: response.headers,
                }),
              );
            },
          };
        },
      },
      Date: { now: () => now },
      setTimeout(callback: () => void, delay: number) {
        if (delay < 60_000) {
          now += delay;
          queueMicrotask(callback);
        }
      },
      clearTimeout() {},
      URL,
      Response,
      Headers,
      ReadableStream,
      AbortController,
      async fetch(input: string | Request, init?: RequestInit) {
        const url = typeof input === "string" ? input : input.url;
        network.push(url);
        if (new URL(url).pathname === font)
          return new Response("font", {
            headers: { "Content-Type": "font/woff2" },
          });
        if (init?.headers) {
          assert.equal(
            new Headers(init.headers).get("Range"),
            "bytes=0-131071",
          );
          return new Response("video!", {
            status: 206,
            headers: {
              "Content-Type": "video/mp4",
              "Cache-Control": "public, immutable",
              "Content-Range": "bytes 0-5/6",
            },
          });
        }
        return new Response("server");
      },
    },
  );
  function queue(id: string) {
    let pending: Promise<void> | undefined;
    handlers.get("message")!({
      data: {
        type: "WARM_SLIDE_MEDIA",
        paths: [path, "/api/auth/me"],
        fonts: ["500-normal"],
      },
      source: { id },
      waitUntil: (promise: Promise<void>) => {
        pending = promise;
      },
    });
    return pending;
  }
  function load(url: string, range?: string) {
    let pending: Promise<Response> | undefined;
    handlers.get("fetch")!({
      request: new Request(key(url), {
        headers: range ? { Range: range } : {},
      }),
      respondWith: (promise: Promise<Response>) => {
        pending = promise;
      },
    });
    return pending;
  }
  await Promise.all([queue("controller"), queue("audience")]);
  assert.deepEqual(network, [key(font), key(path)]);
  const video = await load(path, "bytes=1-3");
  assert.equal(video?.status, 206);
  assert.equal(video?.headers.get("Content-Range"), "bytes 1-3/6");
  assert.equal(await video?.text(), "ide");
  assert.equal(await (await load(font))?.text(), "font");
  assert.equal(load("/api/auth/me"), undefined);
  assert.deepEqual(network, [key(font), key(path)]);
  now += 7 * 24 * 60 * 60 * 1000;
  assert.equal(await (await load(path))?.text(), "server");
  assert.ok(!records.get("epsilon-slide-media-v1")?.has(key(path)));
  await load(font);
  assert.ok(!records.get("epsilon-slide-media-v1")?.has(key(font)));
});
