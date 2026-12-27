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
  const opened: string[] = [];
  const notifications: { title: string; options: NotificationOptions }[] = [];
  const network = { onLine: true };
  const shellHtml =
    '<meta name="application-name" content="Epsilon"><div id="root">network</div>';
  let networkResponse: (() => Promise<Response>) | undefined;
  let claims = 0,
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
      .replace("__EPSILON_FILES__", JSON.stringify(files))
      .replace(
        "__EPSILON_OFFLINE_TEXT__",
        JSON.stringify({
          en: "Reconnect and reopen Epsilon.",
          es: "Vuelve a abrir Epsilon.",
        }),
      ),
    {
      self: {
        location: { origin: "https://epsilon.test" },
        navigator: network,
        addEventListener: (name: string, handler: any) =>
          handlers.set(name, handler),
        skipWaiting: async () => {
          activations++;
        },
        registration: {
          showNotification: async (
            title: string,
            options: NotificationOptions,
          ) => {
            notifications.push({ title, options });
          },
        },
        clients: {
          openWindow: async (url: string) => {
            opened.push(url);
          },
          matchAll: async () => clients,
          claim: async () => {
            claims++;
          },
        },
      },
      caches,
      URL,
      Response,
      Request: WorkerRequest,
      AbortController,
      setTimeout,
      clearTimeout,
      fetch: async (request: any) => {
        requests.push(request.url);
        if (!network.onLine) throw new TypeError("Offline");
        if (networkResponse) return networkResponse();
        return new Response(shellHtml, {
          headers: { "Content-Type": "text/html" },
        });
      },
    },
  );
  async function lifecycle(name: string, event = {}) {
    let task: Promise<unknown> | undefined;
    handlers.get(name)!({
      ...event,
      waitUntil: (promise: Promise<unknown>) => {
        task = promise;
      },
    });
    await task;
  }
  function fetchRequest(
    path: string,
    mode = "cors",
    method = "GET",
    destination = "",
  ) {
    let result: Promise<Response> | undefined;
    handlers.get("fetch")!({
      request: {
        url: new URL(path, "https://epsilon.test").href,
        mode,
        method,
        destination,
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
    opened,
    notifications,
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
    async prepare() {
      let task: Promise<unknown> | undefined;
      handlers.get("message")!({
        data: { type: "PREPARE_OFFLINE_SHELL" },
        waitUntil: (promise: Promise<unknown>) => {
          task = promise;
        },
      });
      await task;
    },
    fetchRequest,
    verify,
    setOffline: () => {
      network.onLine = false;
    },
    serve: (reply: () => Promise<Response>) => {
      networkResponse = reply;
    },
    shellHtml,
    claims: () => claims,
  };
}
test("cold Charts and Slides navigation and renderer assets work offline without caching private API responses", async () => {
  const w = worker();
  await w.lifecycle("install");
  await w.lifecycle("activate");
  w.setOffline();
  assert.equal(w.claims(), 1);
  assert.equal(
    await (await w.fetchRequest(
      "/songs/example?arrangement=a",
      "navigate",
    ))!.text(),
    "app shell",
  );
  assert.equal(
    await (await w.fetchRequest("/plans/services/example", "navigate"))!.text(),
    "app shell",
  );
  assert.equal(
    await (await w.fetchRequest(
      "/charts/services/example?page=2",
      "navigate",
    ))!.text(),
    "app shell",
  );
  assert.equal(
    await (await w.fetchRequest(
      "/slides/services/example/audience",
      "navigate",
    ))!.text(),
    "app shell",
  );
  assert.equal(
    await (await w.fetchRequest(
      "/slides/services/example/confidence",
      "navigate",
    ))!.text(),
    "app shell",
  );
  assert.equal(
    await (await w.fetchRequest("/", "navigate"))!.text(),
    "app shell",
  );
  assert.equal(
    await (await w.fetchRequest("/index.html", "navigate"))!.text(),
    "app shell",
  );
  assert.equal(
    await (await w.fetchRequest("/music-stand", "navigate"))!.text(),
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
  assert.equal(w.requests.length, 0);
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

test("cached home starts without a network probe even when the device reports online", async () => {
  const w = worker();
  await w.lifecycle("install");
  w.serve(() => new Promise(() => {}));
  for (const path of ["/", "/index.html", "/charts"])
    assert.equal(
      await (await w.fetchRequest(path, "navigate"))!.text(),
      "app shell",
    );
  assert.equal(w.requests.length, 0);
  assert.equal((await w.verify()).ready, true);
});

test("a missing shell can recover online but rejects a proxy login page", async () => {
  const w = worker();
  assert.equal(
    await (await w.fetchRequest("/", "navigate"))!.text(),
    w.shellHtml,
  );
  w.serve(
    async () =>
      new Response("<p>Gateway sign-in</p>", {
        headers: { "Content-Type": "text/html" },
      }),
  );
  assert.equal((await w.fetchRequest("/", "navigate")!).status, 503);
});

test("reopening online repairs evicted app files before an offline cold start", async () => {
  const w = worker();
  await w.lifecycle("install");
  w.records.delete("epsilon-shell-test");
  await w.prepare();
  w.setOffline();
  assert.equal((await w.verify()).ready, true);
  assert.equal(
    await (await w.fetchRequest(
      "/slides",
      "same-origin",
      "GET",
      "document",
    ))!.text(),
    "app shell",
  );
  assert.equal(
    await (await w.fetchRequest("/", "navigate"))!.text(),
    "app shell",
  );
});

test("offline navigation recovers an earlier shell when available and otherwise returns an app-owned error page", async () => {
  const w = worker();
  w.records.set(
    "epsilon-shell-old",
    new Map([["/index.html", new Response("previous shell")]]),
  );
  w.setOffline();
  assert.equal(
    await (await w.fetchRequest("/charts", "navigate"))!.text(),
    "previous shell",
  );
  w.records.delete("epsilon-shell-old");
  const response = await w.fetchRequest("/", "navigate")!;
  assert.equal(response.status, 503);
  assert.match(await response.text(), /Reconnect and reopen Epsilon/);
  assert.equal(w.requests.length, 0);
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

test("assignment push notifications open My assignments without navigating other windows", async () => {
  const w = worker();
  const assignmentId = "bbfb2060-935d-4942-9a26-6c8cae6569d1";
  const message = {
    title: "Assignment reminder",
    body: "Sunday worship · Piano",
    assignmentId,
    serviceId: "service",
  };
  await w.lifecycle("push", { data: { json: () => message } });
  assert.equal(w.notifications[0].title, message.title);
  assert.equal(w.notifications[0].options.body, message.body);
  let closed = false;
  await w.lifecycle("notificationclick", {
    notification: {
      data: w.notifications[0].options.data,
      close: () => {
        closed = true;
      },
    },
  });
  assert.ok(closed);
  assert.deepEqual(w.opened, [
    `https://epsilon.test/?assignment=${assignmentId}`,
  ]);
});
