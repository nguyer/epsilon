import { test } from "node:test";
import assert from "node:assert/strict";
import { writeChartRoute } from "../src/routes";

test("late chart updates leave Home and settings URLs intact", (t) => {
  const url = new URL("https://example.test/charts");
  Object.assign(globalThis, {
    location: url,
    history: {
      replaceState(_state: unknown, _title: string, path: string) {
        url.href = new URL(path, url).href;
      },
    },
  });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "location");
    Reflect.deleteProperty(globalThis, "history");
  });
  writeChartRoute("/charts/services/one", { page: 2 });
  assert.equal(url.pathname + url.search, "/charts/services/one?page=2");
  for (const destination of ["/", "/account", "/charts/settings"]) {
    url.href = new URL(destination, url).href;
    writeChartRoute("/charts/services/one", { page: 3 });
    writeChartRoute("/charts/songs/two");
    assert.equal(url.pathname + url.search, destination);
  }
});
