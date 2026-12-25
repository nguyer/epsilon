import { test } from "node:test";
import assert from "node:assert/strict";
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
