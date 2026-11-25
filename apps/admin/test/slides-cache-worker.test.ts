import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";

const workerModule = readFileSync(
  new URL("../src/slides/asset-worker.js", import.meta.url),
  "utf8",
);
const store = readFileSync(
  new URL("../src/slides/asset-store.js", import.meta.url),
  "utf8",
).replace(/^export /gm, "");
const worker = store + workerModule.replace(/^import .*\n/m, "");
const font = "/barlow.woff2";
const current = "/current.mp4";
const later = "/later.png";
const day = 24 * 60 * 60 * 1000;

test("the Slides worker downloads in priority order, reuses hits and expires by last access", async () => {
  const indexedDB = new IDBFactory();
  const network: string[] = [];
  let now = Date.now();
  async function run(urls: string[]) {
    const assets = await new Promise<string[]>((resolve) => {
      const delivered: string[] = [];
      const self = {
        onmessage: (event: { data: unknown }) => {
          void event;
        },
        postMessage(message: { url: string; blob?: Blob }) {
          assert.ok(message.blob);
          delivered.push(message.url);
          if (delivered.length === urls.length) resolve(delivered);
        },
      };
      runInNewContext(worker, {
        self,
        indexedDB,
        IDBKeyRange,
        Response,
        AbortController,
        setTimeout,
        clearTimeout,
        Date: { now: () => now },
        fetch(url: string) {
          network.push(url);
          const type =
            url === font
              ? "font/woff2"
              : url === current
                ? "video/mp4"
                : "image/png";
          return new Response("asset", { headers: { "Content-Type": type } });
        },
      });
      self.onmessage({
        data: urls.map((url, index) => ({
          url,
          kind: url === font ? "font" : "media",
          urgent: index < 2,
        })),
      });
    });
    assert.deepEqual(assets, urls);
  }
  await run([font, current, later]);
  assert.deepEqual(network, [font, current, later]);
  now += 10 * day;
  await run([current]);
  assert.deepEqual(network, [font, current, later]);
  now += 5 * day;
  await run([current, font, later]);
  assert.deepEqual(network, [font, current, later, font, later]);
});

test("cached slide videos answer Safari's range probe without using the network", async () => {
  const origin = "https://epsilon.test";
  const path = "/api/media/assets/11111111-1111-4111-8111-111111111111/content";
  const indexedDB = new IDBFactory();
  const handler = readFileSync(
    new URL("../src/offline/slide-video.js", import.meta.url),
    "utf8",
  );
  type VideoRequest = {
    request: Request;
    respondWith: (response: Promise<Response>) => void;
  };
  let onFetch: (event: VideoRequest) => void = () =>
    assert.fail("No fetch listener");
  const seed = runInNewContext(
    store + handler + "\ntransaction((assets) => { assets.put(entry); });",
    {
      indexedDB,
      IDBKeyRange,
      Date,
      Response,
      Headers,
      URL,
      entry: {
        url: path,
        blob: new Blob(["abcdef"], { type: "video/mp4" }),
        accessed: Date.now(),
      },
      fetch: () => assert.fail("Cache hit went to the network"),
      self: {
        location: { origin },
        addEventListener(type: string, callback: typeof onFetch) {
          assert.equal(type, "fetch");
          onFetch = callback;
        },
      },
    },
  );
  await seed;
  function request(range: string) {
    return new Promise<Response>((resolve) =>
      onFetch({
        request: new Request(origin + path + "?slides-cache=1", {
          headers: { Range: range },
        }),
        respondWith: resolve,
      }),
    );
  }
  const probe = await request("bytes=0-1");
  assert.equal(probe.status, 206);
  assert.equal(probe.headers.get("Content-Range"), "bytes 0-1/6");
  assert.equal(probe.headers.get("Content-Length"), "2");
  assert.equal(probe.headers.get("Content-Type"), "video/mp4");
  assert.equal(await probe.text(), "ab");
  const suffix = await request("bytes=-2");
  assert.equal(await suffix.text(), "ef");
  assert.equal((await request("bytes=9-")).status, 416);
});
