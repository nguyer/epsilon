import { test } from "node:test";
import assert from "node:assert/strict";
import { sortedAccounts } from "../src/native/account-order";
import { detectPlatform } from "../src/platform";

test("only native main frames can open the account picker", async () => {
  const page = Object.assign(new EventTarget(), { navigator: {} });
  const host = page as unknown as Window;
  Object.assign(page, { top: page });
  assert.equal(detectPlatform(host).accounts, undefined);
  const actions: unknown[] = [];
  const port = Object.assign(new EventTarget(), {
    postMessage(text: string) {
      const { id, ...command } = JSON.parse(text);
      actions.push(command);
      port.dispatchEvent(
        new MessageEvent("message", { data: JSON.stringify({ reply: id }) }),
      );
    },
  });
  Object.assign(page, { epsilonAccountsV1: port });
  const android = detectPlatform(host);
  assert.equal(android.host, "android");
  await android.accounts!.postMessage({ action: "identity", name: "musician" });
  await android.accounts!.postMessage({ action: "open" });
  await android.accounts!.postMessage({ action: "identity", name: null });
  assert.deepEqual(actions, [
    { action: "identity", name: "musician" },
    { action: "open" },
    { action: "identity", name: null },
  ]);
  const ios = { postMessage: async () => true };
  Object.assign(page, {
    webkit: { messageHandlers: { epsilonAccountsV1: ios } },
  });
  assert.equal(detectPlatform(host).accounts, ios);
  Object.assign(page, { top: {} });
  assert.equal(detectPlatform(host).accounts, undefined);
});

test("the switcher sorts by church or host, then groups accounts on each server", () => {
  const entries = [
    { address: "https://z.example", churchName: "Central", name: "Zoe" },
    { address: "https://beta.example" },
    { address: "https://a.example", churchName: "central", name: "Tom" },
    { address: "https://z.example", churchName: "Central", name: "Ana" },
    { address: "https://x.example", churchName: "Ágape" },
    { address: "https://delta.example", churchName: "" },
  ];
  assert.deepEqual(
    sortedAccounts(entries, "es"),
    [4, 1, 2, 3, 0, 5].map((i) => entries[i]),
  );
});

test("desktop account and file bridges only reach the main frame", () => {
  const endpoint = { postMessage: async () => true };
  const page = {
    navigator: {},
    epsilonDesktop: { accounts: endpoint, storage: endpoint },
  };
  const host = Object.assign(page, { top: page }) as unknown as Window;
  const desktop = detectPlatform(host);
  assert.equal(desktop.host, "desktop");
  assert.equal(desktop.accounts, endpoint);
  assert.equal(desktop.storage, endpoint);
  Object.assign(page, { top: {} });
  assert.equal(detectPlatform(host).storage, undefined);
  assert.equal(detectPlatform(host).accounts, undefined);
});
