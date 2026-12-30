import { hasSoundtrack } from "../src/slides/video-audio";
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
const worker =
  store + workerModule.replace(/^import [\s\S]*?from "\.\/assets";/m, "");
const font = "/sample-font.woff2";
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
        postMessage(message: { url: string; blob?: Blob; stored?: boolean }) {
          assert.ok(message.blob);
          assert.equal(message.stored, true);
          delivered.push(message.url);
          if (delivered.length === urls.length) resolve(delivered);
        },
      };
      runInNewContext(worker, {
        hasSoundtrack,
        self,
        indexedDB,
        IDBKeyRange,
        Response,
        AbortController,
        AbortSignal,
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
        version: "video-v2",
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
  function request(
    range: string,
    method = "GET",
    ifRange?: string,
    target = path,
    version?: string,
  ) {
    return new Promise<Response>((resolve) =>
      onFetch({
        request: new Request(
          origin +
            target +
            "?slides-cache=1" +
            (version ? "&v=" + version : ""),
          {
            method,
            headers: {
              Range: range,
              ...(ifRange ? { "If-Range": ifRange } : {}),
            },
          },
        ),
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
  const head = await request("bytes=0-1", "HEAD");
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("Content-Length"), "6");
  assert.equal(await head.text(), "");
  const conditional = await request("bytes=0-1", "GET", '"old-etag"');
  assert.equal(conditional.status, 200);
  assert.equal(await conditional.text(), "abcdef");
  const refreshed = await request(
    "bytes=0-1",
    "GET",
    '"video-v2"',
    path,
    "video-v2",
  );
  assert.equal(refreshed.status, 206);
  assert.equal(await refreshed.text(), "ab");
  assert.equal(
    (await request("bytes=0-1", "GET", undefined, path, "video-v1")).status,
    404,
  );
  const miss = await request(
    "bytes=0-1",
    "GET",
    undefined,
    path.replace("11111111", "22222222"),
  );
  assert.equal(miss.status, 404);
});

test("the Slides worker verifies video byte counts and returns a version without cloning cached videos", async () => {
  const indexedDB = new IDBFactory();
  const requests: string[] = [];
  type Result = {
    url: string;
    version?: string;
    blob?: Blob;
    stored?: boolean;
    video?: boolean;
  };
  async function run(cacheOnly: boolean, length: number) {
    return new Promise<Result>((resolve) => {
      const self = {
        onmessage: (_event: { data: unknown }) => {},
        postMessage: resolve,
      };
      runInNewContext(worker, {
        hasSoundtrack,
        self,
        indexedDB,
        IDBKeyRange,
        Response,
        AbortController,
        AbortSignal,
        setTimeout,
        clearTimeout,
        fetch(url: string) {
          requests.push(url);
          return new Response("video", {
            headers: {
              "Content-Type": "video/mp4",
              "Content-Length": String(length),
            },
          });
        },
      });
      self.onmessage({
        data: [
          {
            url: current,
            kind: "media",
            urgent: true,
            rangePlayback: true,
            cacheOnly,
          },
        ],
      });
    });
  }

  assert.deepEqual(Object.keys(await run(false, 6)), ["url"]);
  assert.deepEqual(Object.keys(await run(true, 5)), ["url"]);
  const stored = await run(false, 5);
  assert.equal(stored.stored, true);
  assert.equal(stored.video, true);
  assert.ok(stored.version);
  assert.equal(stored.blob, undefined);
  const reopened = await run(true, 5);
  assert.equal(reopened.version, stored.version);
  assert.equal(reopened.blob, undefined);
  assert.deepEqual(requests, [current, current]);
});

test("generated thumbnail bytes survive service switches without replacing an existing thumbnail", async () => {
  const indexedDB = new IDBFactory();
  const data = await runInNewContext(
    store +
      `
      (async () => {
        const url = "/api/media/assets/test/thumbnail";
        const videoUrl = "/api/media/assets/test/content";
        await storeGeneratedThumbnail(url, videoUrl, new Blob(["orphan"], { type: "image/jpeg" }));
        if (await cachedAsset(url)) throw new Error("Generated thumbnail was saved without its video");
        await transaction((store) => {
          store.put({ url: videoUrl, blob: new Blob(["video"]), accessed: Date.now() });
        });
        await storeGeneratedThumbnail(url, videoUrl, new Blob(["first still"], { type: "image/jpeg" }));
        await storeGeneratedThumbnail(url, videoUrl, new Blob(["second still"], { type: "image/jpeg" }));
        return await (await cachedAsset(url)).text();
      })()
    `,
    { indexedDB, IDBKeyRange, Blob, Date },
  );
  assert.equal(data, "first still");
});

test("popouts read cached media without a download lock and leave misses to native playback", async () => {
  const indexedDB = new IDBFactory();
  const context = { indexedDB, IDBKeyRange, Blob, Date };
  await runInNewContext(
    store +
      `transaction((store) => {
      store.put({ url: "/current.mp4", blob: new Blob(["video"], { type: "video/mp4" }), accessed: Date.now(), version: "cached" });
    })`,
    context,
  );
  type Message = { url: string; stored?: boolean; version?: string };
  const results = await new Promise<Message[]>((resolve) => {
    const delivered: Message[] = [];
    const self = {
      onmessage: (_event: { data: unknown }) => {},
      postMessage(message: Message) {
        delivered.push(message);
        if (delivered.length === 2) resolve(delivered);
      },
    };
    runInNewContext(worker, {
      hasSoundtrack,
      ...context,
      self,
      Response,
      AbortController,
      AbortSignal,
      setTimeout,
      clearTimeout,
      navigator: {
        locks: {
          request: () => assert.fail("The popout tried a download lock"),
        },
      },
      fetch: () => assert.fail("The popout downloaded a file before playback"),
    });
    self.onmessage({
      data: [current, later].map((url) => ({
        url,
        kind: "media",
        streamUncached: true,
        rangePlayback: true,
      })),
    });
  });
  assert.equal(results[0].stored, true);
  assert.equal(results[0].version, "cached");
  assert.deepEqual(Object.keys(results[1]), ["url"]);
  assert.equal(results[1].url, later);
});

test("hosting reuses fingerprints and can replay a missed verification without downloading", async () => {
  const context = { indexedDB: new IDBFactory(), IDBKeyRange, Date, Blob };
  await runInNewContext(
    store +
      `
 transaction(store=>{store.put({url:"/current.mp4",blob:new Blob([new Uint8Array(1024*1024)],{type:"video/mp4"}),accessed:Date.now(),fingerprint:"x".repeat(44)})})
 `,
    context,
  );
  const results: unknown[] = [];
  let checks = 0;
  const self = {
    onmessage: (_event: { data: unknown }) => {},
    postMessage: (message: unknown) => results.push(message),
  };
  runInNewContext(worker, {
    hasSoundtrack,
    ...context,
    self,
    AbortController,
    AbortSignal,
    setTimeout,
    clearTimeout,
    blobChecksum: () => {
      checks++;
      throw Error("unnecessary scan");
    },
    fetch: () => assert.fail("unexpected download"),
  });
  const request = {
    url: current,
    kind: "media",
    rangePlayback: true,
    cacheOnly: true,
    verify: true,
  };
  self.onmessage({ data: [request] });
  async function waitFor(n: number) {
    for (let i = 0; i < 100 && results.length < n; i++)
      await new Promise((r) => setTimeout(r, 5));
    assert.equal(results.length, n);
  }
  await waitFor(1);
  self.onmessage({ data: { recheck: [current] } });
  await waitFor(2);
  assert.equal(checks, 0);
  for (const result of results)
    assert.ok(
      (result as { checked: boolean }).checked &&
        (result as { stored: boolean }).stored,
    );
});

test("presentation preparation prefers LAN, then server, then internet peers for missing server files", async () => {
  const order: string[] = [];
  const indexedDB = new IDBFactory();
  const messages: string[] = [];
  const finished = new Promise<void>((resolve, reject) => {
    const self = {
      onmessage(_event: { data: unknown }) {},
      async postMessage(message: {
        url: string;
        lookup?: string;
        internet?: boolean;
        stored?: boolean;
      }) {
        try {
          if (message.lookup) {
            order.push((message.internet ? "remote:" : "peer:") + message.url);
            const found = message.url === current || !!message.internet;
            if (found)
              await storeAsset(
                message.url,
                new Blob(["movie"], { type: "video/mp4" }),
              );
            self.onmessage({
              data: { lookup: message.lookup, found },
            });
          } else if (message.stored) {
            messages.push(message.url);
            if (messages.length === 3) resolve();
          } else reject(Error("not stored"));
        } catch (e) {
          reject(e);
        }
      },
    };
    const storeAsset = runInNewContext(worker + "\n;putAsset", {
      self,
      indexedDB,
      IDBKeyRange,
      Response,
      AbortController,
      AbortSignal,
      setTimeout,
      clearTimeout,
      fetch(url: string) {
        order.push("server:" + url);
        if (url === "unsynced") return new Response(null, { status: 404 });
        return new Response("asset", {
          headers: { "Content-Type": "image/png" },
        });
      },
    });
    self.onmessage({
      data: [current, later, "unsynced"].map((url) => ({
        url,
        kind: "media",
        peerFirst: true,
      })),
    });
  });
  await finished;
  assert.deepEqual(order, [
    "peer:" + current,
    "peer:" + later,
    "server:" + later,
    "peer:unsynced",
    "server:unsynced",
    "remote:unsynced",
  ]);
});
