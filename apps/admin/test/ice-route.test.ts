import { test } from "node:test";
import assert from "node:assert/strict";
import { internetPath, isInternetPair } from "../src/slides/ice-route";
import { PeerSources } from "../src/slides/peer-sources";
import { readResource } from "../src/slides/session-resource";
import type { LocalShare } from "../src/slides/local-share";

test("resource routing follows the selected ICE path", async () => {
  const local = { type: "host", address: "192.168.1.1" };
  for (const address of ["10.0.0.1", "another.local", "fd31::1", "172.22.0.1"])
    assert.equal(isInternetPair(local, { type: "host", address }), false);
  for (const type of ["srflx", "relay", "prflx"])
    assert.equal(isInternetPair({ type }, local), true);
  assert.equal(
    isInternetPair(local, { type: "host", address: "203.0.113.5" }),
    true,
  );
  const stats = new Map<string, object>([
    ["t", { type: "transport", selectedCandidatePairId: "pair" }],
    [
      "pair",
      { type: "candidate-pair", localCandidateId: "a", remoteCandidateId: "b" },
    ],
    ["a", { candidateType: "host" }],
    ["b", { candidateType: "host", address: "192.168.0.1" }],
    [
      "unused",
      {
        type: "candidate-pair",
        state: "succeeded",
        nominated: true,
        id: "unused",
      },
    ],
  ]);
  const pc = { getStats: async () => stats } as unknown as RTCPeerConnection;
  assert.equal(await internetPath(pc), false);
  stats.set("b", { candidateType: "relay" });
  assert.equal(await internetPath(pc), true);
  assert.equal(await internetPath({} as RTCPeerConnection), true);
});
test("the host prefers nearby files then server then remote peers, including offline", async () => {
  const sources = new PeerSources("account");
  const calls: string[] = [];
  let nearby = false;
  const file = new Blob(["example"]);
  const peer = (internet: boolean) =>
    ({
      internet,
      canSupply: true,
      pull: async () => {
        calls.push(internet ? "remote" : "local");
        return internet || nearby ? file : undefined;
      },
    }) as unknown as LocalShare;
  sources.connect([peer(true), peer(false)]);
  const url = "session-audio/song/0/6";
  const request = async (available: boolean) => {
    calls.length = 0;
    assert.equal(
      await sources.request(url, undefined, async () => {
        calls.push("server");
        if (!available) throw Error("unsynced");
        return file;
      }),
      file,
    );
  };
  await request(true);
  assert.deepEqual(calls, ["local", "server"]);
  await request(false);
  assert.deepEqual(calls, ["local", "server", "remote"]);
  calls.length = 0;
  await sources.request(url);
  assert.deepEqual(calls, ["local", "remote"]);
  nearby = true;
  await request(true);
  assert.deepEqual(calls, ["local"]);
});
test("direct session downloads restrict URLs and reject partial responses", async (t) => {
  const url = "/api/media/assets/example/content";
  const signal = new AbortController().signal;
  const request = t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response("file", { headers: { "content-type": "image/jpeg" } }),
  );
  for (const path of [
    "https://example.org",
    "/api/admin",
    "/api/media/assets/../content",
  ])
    assert.equal(await readResource(path, signal), undefined);
  assert.equal(request.mock.callCount(), 0);
  assert.equal(await (await readResource(url, signal))?.text(), "file");
  request.mock.mockImplementation(
    async () =>
      new Response("file", {
        status: 206,
        headers: { "content-type": "image/jpeg" },
      }),
  );
  assert.equal(await readResource(url, signal), undefined);
});
