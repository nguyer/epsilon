import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
const source = readFileSync(
  new URL("../src/offline/worker.js", import.meta.url),
  "utf8",
);
function worker(failInstall = false) {
  const handlers = new Map<string, (event: any) => void>();
  const records = new Map<string, Map<string, Response>>();
  const requests: string[] = [];
  let offline = false,
    claims = 0,
    activations = 0;
  let clients: { id: string }[] = [];
  const files = [
    "/index.html",
    "/assets/charts.js",
    "/assets/pdf.worker.mjs",
    "/assets/pdfjs/standard_fonts/font.ttf",
  ];
  const key = (input: any) =>
    new URL(
      typeof input === "string" ? input : input.url,
      "https://epsilon.test",
    ).pathname;
  const caches = {
    async open(name: string) {
      if (!records.has(name)) records.set(name, new Map());
      const data = records.get(name)!;
      return {
        async addAll(urls: any[]) {
          for (const url of urls) {
            if (failInstall && key(url).includes("charts"))
              throw new Error("Interrupted install");
            data.set(
              key(url),
              new Response(key(url) === "/index.html" ? "app shell" : "asset"),
            );
          }
        },
        async match(input: any) {
          return data.get(key(input))?.clone();
        },
      };
    },
    async keys() {
      return [...records.keys()];
    },
    async delete(name: string) {
      return records.delete(name);
    },
  };
  // Relative Request URLs resolve against a service worker's own origin in browsers.
  class WorkerRequest extends Request {
    constructor(url: any, init?: RequestInit) {
      super(new URL(String(url), "https://epsilon.test"), init);
    }
  }
  runInNewContext(
    source
      .replace("__EPSILON_CACHE__", JSON.stringify("epsilon-shell-test"))
      .replace("__EPSILON_FILES__", JSON.stringify(files)),
    {
      self: {
        location: { origin: "https://epsilon.test" },
        addEventListener: (name: string, handler: any) =>
          handlers.set(name, handler),
        skipWaiting: async () => {
          activations++;
        },
        clients: {
          matchAll: async () => clients,
          claim: async () => {
            claims++;
          },
        },
      },
      caches,
      URL,
      Request: WorkerRequest,
      AbortSignal,
      fetch: async (request: any) => {
        requests.push(request.url);
        if (offline) throw new TypeError("Offline");
        return new Response("network");
      },
    },
  );
  async function lifecycle(name: string) {
    let task: Promise<unknown> | undefined;
    handlers.get(name)!({
      waitUntil: (promise: Promise<unknown>) => {
        task = promise;
      },
    });
    await task;
  }
  function fetchRequest(path: string, mode = "cors", method = "GET") {
    let result: Promise<Response> | undefined;
    handlers.get("fetch")!({
      request: {
        url: new URL(path, "https://epsilon.test").href,
        mode,
        method,
      },
      respondWith: (response: Promise<Response>) => {
        result = response;
      },
    });
    return result;
  }
  async function verify() {
    let task: Promise<unknown> | undefined, reply: any;
    handlers.get("message")!({
      data: { type: "VERIFY_OFFLINE_SHELL" },
      ports: [
        {
          postMessage: (message: any) => {
            reply = message;
          },
        },
      ],
      waitUntil: (promise: Promise<unknown>) => {
        task = promise;
      },
    });
    await task;
    return reply;
  }
  return {
    records,
    requests,
    activations: () => activations,
    setClients: (ids: string[]) => {
      clients = ids.map((id) => ({ id }));
    },
    async report(clientId: string, files: string[]) {
      let task: Promise<unknown> | undefined;
      handlers.get("message")!({
        source: { id: clientId },
        data: { type: "CLIENT_SHELL_FILES", files },
        waitUntil: (promise: Promise<unknown>) => {
          task = promise;
        },
      });
      await task;
    },
    lifecycle,
    fetchRequest,
    verify,
    setOffline: () => {
      offline = true;
    },
    claims: () => claims,
  };
}
test("cold Charts navigation and all renderer assets work offline without caching private API responses", async () => {
  const w = worker();
  await w.lifecycle("install");
  await w.lifecycle("activate");
  w.setOffline();
  assert.equal(w.claims(), 1);
  assert.equal(
    await (await w.fetchRequest(
      "/charts/services/example?page=2",
      "navigate",
    ))!.text(),
    "app shell",
  );
  assert.equal(
    await (await w.fetchRequest("/", "navigate"))!.text(),
    "app shell",
  );
  assert.equal(
    await (await w.fetchRequest("/assets/pdf.worker.mjs"))!.text(),
    "asset",
  );
  assert.equal(w.fetchRequest("/api/auth/me"), undefined);
  assert.equal(w.fetchRequest("/api/resources/private-pdf"), undefined);
  assert.equal(w.fetchRequest("/api/auth/login", "cors", "POST"), undefined);
  assert.equal(
    w.fetchRequest("https://other.test/assets/charts.js"),
    undefined,
  );
  assert.equal(w.requests.length, 1);
  assert.equal(new URL(w.requests[0]).pathname, "/");
  assert.equal((await w.verify()).ready, true);
  w.records.get("epsilon-shell-test")!.delete("/assets/charts.js");
  assert.equal((await w.verify()).ready, false);
});
test("failed installations remove only the incomplete new cache; updates activate without forcing open clients to reload", async () => {
  const w = worker(true);
  w.records.set("epsilon-shell-old", new Map());
  await assert.rejects(w.lifecycle("install"), /Interrupted/);
  assert.ok(w.records.has("epsilon-shell-old"));
  assert.ok(!w.records.has("epsilon-shell-test"));
  const good = worker();
  good.records.set("epsilon-shell-old", new Map());
  good.records.set("unrelated", new Map());
  await good.lifecycle("install");
  await good.lifecycle("activate");
  assert.ok(!good.records.has("epsilon-shell-old"));
  assert.ok(good.records.has("unrelated"));
  assert.equal(w.activations(), 0);
  assert.equal(good.activations(), 1);
  assert.ok(!source.includes(".navigate("));
});

test("online homepage uses the current shell while Charts retains its complete offline version", async () => {
  const w = worker();
  await w.lifecycle("install");
  assert.equal(
    await (await w.fetchRequest("/", "navigate"))!.text(),
    "network",
  );
  assert.equal(
    await (await w.fetchRequest("/charts", "navigate"))!.text(),
    "app shell",
  );
  assert.equal(w.requests.length, 1);
  assert.equal((await w.verify()).ready, true);
});

test("new workers activate without losing assets used by open legacy Charts/Slides pages", async () => {
  const w = worker();
  w.records.set(
    "epsilon-shell-old",
    new Map([
      ["/index.html", new Response("legacy app")],
      ["/assets/legacy-charts.js", new Response("legacy lazy chunk")],
      ["/assets/legacy.css", new Response("legacy styles")],
    ]),
  );
  w.setClients(["legacy-player", "new-home"]);
  await w.lifecycle("install");
  assert.equal(w.activations(), 1);
  await w.lifecycle("activate");
  assert.ok(
    w.records.has("epsilon-shell-old"),
    "unknown legacy clients protect their existing files",
  );
  w.setOffline();
  assert.equal(
    await (await w.fetchRequest("/assets/legacy-charts.js"))!.text(),
    "legacy lazy chunk",
  );
  assert.equal(
    await (await w.fetchRequest("/charts", "navigate"))!.text(),
    "app shell",
  );
  await w.report("new-home", ["/assets/charts.js"]);
  assert.ok(w.records.has("epsilon-shell-old"));
  await w.report("legacy-player", [
    "/assets/legacy-charts.js",
    "/assets/legacy.css",
  ]);
  assert.ok(
    w.records.has("epsilon-shell-old"),
    "known legacy clients retain the matching version",
  );
  w.setClients(["new-home"]);
  await w.report("new-home", ["/assets/charts.js"]);
  assert.ok(
    !w.records.has("epsilon-shell-old"),
    "unused versions are reclaimed after legacy windows close",
  );
  assert.ok(w.records.has("epsilon-shell-test"));
  assert.equal(w.fetchRequest("/api/auth/assignments"), undefined);
});
