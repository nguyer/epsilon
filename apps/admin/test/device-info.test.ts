import assert from "node:assert/strict";
import { test } from "node:test";
import { deviceKind, browserName } from "../src/device-info";
test("browser labels prefer specific brands despite Chrome and Safari tokens", () => {
  assert.equal(browserName("Chrome/130 Safari/537 Edg/130"), "Edge");
  assert.equal(browserName("iPhone AppleWebKit EdgiOS/130 Safari/604"), "Edge");
  assert.equal(
    browserName("Macintosh AppleWebKit Version/18 Safari/604"),
    "Safari",
  );
  assert.equal(browserName("Android Chrome/128 Mobile Safari/537"), "Chrome");
  assert.equal(browserName("iPad FxiOS/130 Safari/604"), "Firefox");
});
test("device icons distinguish desktop, phone, and tablet even for desktop-mode iPad", () => {
  assert.equal(deviceKind("Macintosh", 0), "desktop");
  assert.equal(deviceKind("Macintosh", 5), "tablet");
  assert.equal(deviceKind("Android Mobile", 5), "phone");
  assert.equal(deviceKind("Android", 5), "tablet");
  assert.equal(deviceKind("iPhone", 5), "phone");
});
