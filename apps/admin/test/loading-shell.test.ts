import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const bootstrap = /<script>([\s\S]*?)<\/script>/.exec(html)![1];
function boot(
  pathname: string,
  storage: Record<string, string> = {},
  { blocked = false, dark = false, standalone = false } = {},
) {
  const viewport = {
    content: /name="viewport"\s+content="([^"]+)"/.exec(html)![1],
  };
  const document = {
    querySelector: (selector: string) =>
      selector === 'meta[name="viewport"]' ? viewport : null,
    title: "",
    documentElement: { dataset: {} as Record<string, string> },
  };
  runInNewContext(bootstrap, {
    document,
    navigator: { standalone },
    location: { pathname },
    matchMedia: () => ({ matches: dark }),
    localStorage: {
      getItem(key: string) {
        if (blocked) throw new Error("Blocked");
        return storage[key] ?? null;
      },
    },
  });
  return {
    title: document.title,
    viewport: viewport.content,
    bootAppearance: document.documentElement.dataset.bootAppearance,
    bootOutput: document.documentElement.dataset.bootOutput,
  };
}
test("app titles are set before loading JavaScript application modules", () => {
  for (const name of ["Plans", "Slides", "Media", "Songs", "Charts", "People"])
    assert.equal(boot("/" + name.toLowerCase()).title, `${name} · Epsilon`);
  assert.equal(boot("/account").title, "Settings · Epsilon");
  assert.equal(boot("/settings").title, "System settings · Epsilon");
  assert.equal(boot("/").title, "Epsilon");
});
test("loading shell respects Slides appearance, public black outputs and blocked storage", () => {
  const account = {
    "epsilon.offline.account.v1": JSON.stringify({ id: "test" }),
    "epsilon.account.appearance:test": JSON.stringify({ theme: "light" }),
  };
  assert.equal(
    boot("/slides/services/test", { "church.slides.appearance": "dark" })
      .bootAppearance,
    "dark",
  );
  assert.equal(
    boot("/slides", { "church.slides.appearance": "light" }).bootAppearance,
    "light",
  );
  assert.equal(boot("/slides", {}, { blocked: true }).bootAppearance, "dark");
  assert.equal(boot("/songs", {}, { dark: true }).bootAppearance, "dark");
  assert.equal(boot("/songs", account, { dark: true }).bootAppearance, "light");
  assert.equal(boot("/slides").bootAppearance, "dark");
  assert.equal(boot("/charts").bootAppearance, "dark");
  assert.equal(
    boot("/charts", { "church.charts.lightMode": "true" }).bootAppearance,
    "light",
  );
  assert.equal(
    boot("/charts", { "church.charts.appearance": "system" }, { dark: false })
      .bootAppearance,
    "light",
  );
  assert.equal(
    boot(
      "/slides",
      { ...account, "church.slides.appearance": "epsilon" },
      { dark: true },
    ).bootAppearance,
    "light",
  );
  assert.equal(
    boot("/charts", { "church.charts.lightMode": "true" }, { blocked: true })
      .bootAppearance,
    "dark",
  );
  for (const output of ["audience", "confidence"]) {
    const state = boot(`/slides/services/test/${output}`);
    assert.equal(state.bootAppearance, "dark");
    assert.equal(state.bootOutput, "true");
  }
});

test("the installed iOS app keeps the viewport inside the safe area", () => {
  assert.match(
    boot("/charts", {}, { standalone: true }).viewport,
    /viewport-fit=contain/,
  );
  assert.match(boot("/charts").viewport, /viewport-fit=cover/);
});
