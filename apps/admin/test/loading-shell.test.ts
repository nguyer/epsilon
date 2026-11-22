import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const bootstrap = /<script>([\s\S]*?)<\/script>/.exec(html)![1];
function boot(
  pathname: string,
  appearance: string | null = null,
  blocked = false,
) {
  const document = {
    title: "",
    documentElement: { dataset: {} as Record<string, string> },
  };
  runInNewContext(bootstrap, {
    document,
    location: { pathname },
    localStorage: {
      getItem() {
        if (blocked) throw new Error("Blocked");
        return appearance;
      },
    },
  });
  return {
    title: document.title,
    bootAppearance: document.documentElement.dataset.bootAppearance,
    bootOutput: document.documentElement.dataset.bootOutput,
  };
}
test("app titles are set before loading JavaScript application modules", () => {
  for (const name of ["Plans", "Slides", "Media", "Songs", "Charts", "People"])
    assert.equal(boot("/" + name.toLowerCase()).title, `${name} · εpsilon`);
  assert.equal(boot("/settings").title, "System settings · εpsilon");
  assert.equal(boot("/").title, "εpsilon");
});
test("loading shell respects Slides appearance, public black outputs and blocked storage", () => {
  assert.equal(boot("/slides/services/test", "dark").bootAppearance, "dark");
  assert.equal(boot("/slides", "light").bootAppearance, "light");
  assert.equal(boot("/slides", "dark", true).bootAppearance, "dark");
  assert.equal(boot("/songs", "dark").bootAppearance, "light");
  assert.equal(boot("/slides").bootAppearance, "dark");
  assert.equal(boot("/charts").bootAppearance, "dark");
  assert.equal(boot("/charts", "true").bootAppearance, "light");
  assert.equal(boot("/charts", "true", true).bootAppearance, "dark");
  for (const output of ["audience", "confidence"]) {
    const state = boot(`/slides/services/test/${output}`);
    assert.equal(state.bootAppearance, "dark");
    assert.equal(state.bootOutput, "true");
  }
});
