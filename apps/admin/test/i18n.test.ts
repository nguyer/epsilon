import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  markThemeControls,
  themeFieldLabel,
} from "../src/slides/theme-controls";
import { setLanguage, t } from "../src/i18n";
import { resolveLanguage, translate, translateMessage } from "@church/i18n";
import en from "../../../packages/i18n/src/en.json";
import es from "../../../packages/i18n/src/es.json";
import { rememberAccount, readOfflineAccount } from "../src/offline/account";

test("language resolution follows the server until a user chooses an override", () => {
  assert.equal(resolveLanguage(null, "es"), "es");
  assert.equal(resolveLanguage("en", "es"), "en");
  assert.equal(resolveLanguage("es", "en"), "es");
  assert.equal(resolveLanguage("unsupported", "unsupported"), "en");
  assert.equal(translate("es", "My Account"), "Mi cuenta");
  assert.equal(
    translate("es", "Download {v0}", { v0: "Alaba [live].wav" }),
    "Descargar Alaba [live].wav",
  );
  assert.equal(translateMessage("es", "Please sign in."), "Inicia sesión.");
  assert.equal(
    translateMessage("es", "Cannot decode Alaba.wav. Try a PCM WAV export."),
    "No se puede decodificar Alaba.wav. Prueba una exportación WAV PCM.",
  );
  assert.equal(
    translateMessage("es", "Unrecognized external diagnostic"),
    "Unrecognized external diagnostic",
  );
});
test("English and Spanish catalogs cover the same messages and preserve interpolation tokens", () => {
  assert.deepEqual(Object.keys(es).sort(), Object.keys(en).sort());
  for (const [key, value] of Object.entries(en)) {
    assert.ok((es as Record<string, string>)[key]?.trim(), key);
    const params = (s: string) =>
      [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    assert.deepEqual(
      params((es as Record<string, string>)[key]),
      params(value),
      key,
    );
  }
});
test("all literal translation calls have entries and visible JSX text stays in catalogs", () => {
  const root = new URL("../src/", import.meta.url).pathname;
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)],
    );
  for (const file of files(root).filter((f) => /\.tsx?$/.test(f))) {
    const sf = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
      file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    function visit(node: ts.Node) {
      if (
        ts.isCallExpression(node) &&
        ["t", "tr"].includes(node.expression.getText(sf)) &&
        node.arguments[0] &&
        ts.isStringLiteral(node.arguments[0])
      )
        assert.ok(
          Object.hasOwn(en, node.arguments[0].text),
          `${file}: ${node.arguments[0].text}`,
        );
      if (
        ts.isTemplateExpression(node) &&
        ts.isJsxExpression(node.parent) &&
        ts.isJsxAttribute(node.parent.parent) &&
        ["title", "aria-label", "label", "placeholder", "alt"].includes(
          node.parent.parent.name.getText(sf),
        )
      ) {
        const fixed =
          node.head.text +
          node.templateSpans.map((span) => span.literal.text).join("");
        assert.ok(
          !/[A-Za-z]{2}/.test(fixed),
          `${file}: untranslated label template ${node.getText(sf)}`,
        );
      }
      if (ts.isJsxText(node) && /[A-Za-z]/.test(node.text.trim()))
        assert.ok(
          ["εpsilon", "MB", "dB"].includes(node.text.trim()),
          `${file}: untranslated JSX ${node.text.trim()}`,
        );
      if (
        ts.isJsxElement(node) &&
        ts.isIdentifier(node.openingElement.tagName) &&
        node.openingElement.tagName.text === "option" &&
        node.children.some(
          (c) =>
            ts.isJsxExpression(c) &&
            c.expression &&
            ts.isCallExpression(c.expression),
        )
      )
        assert.ok(
          node.openingElement.attributes.properties.some(
            (p) => ts.isJsxAttribute(p) && p.name.getText(sf) === "value",
          ),
          `${file}: translated option needs a stable value`,
        );
      ts.forEachChild(node, visit);
    }
    visit(sf);
  }
});
test("offline accounts retain language preferences without storing authentication secrets", () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      data.set(k, v);
    },
  };
  const user = {
    id: "sample",
    name: "sample",
    userType: "User" as const,
    appAccess: ["charts"],
    language: "es" as const,
    defaultLanguage: "en" as const,
    churchName: "Iglesia central",
    token: "never-store-this",
  };
  rememberAccount(storage, user);
  assert.equal(readOfflineAccount(storage)?.churchName, user.churchName);
  assert.equal(readOfflineAccount(storage)?.language, "es");
  assert.equal(readOfflineAccount(storage)?.defaultLanguage, "en");
  assert.ok(![...data.values()].some((v) => v.includes(user.token)));
  rememberAccount(storage, { ...user, language: null, defaultLanguage: "es" });
  assert.equal(
    resolveLanguage(
      readOfflineAccount(storage)?.language,
      readOfflineAccount(storage)?.defaultLanguage,
    ),
    "es",
  );
});

test("translated theme controls retain override markers and stable field identities", () => {
  const oldDocument = Object.getOwnPropertyDescriptor(globalThis, "document"),
    oldLocation = Object.getOwnPropertyDescriptor(globalThis, "location");
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { documentElement: { lang: "" }, title: "" },
  });
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: { pathname: "/slides" },
  });
  try {
    setLanguage("es");
    const result = markThemeControls(
      createElement(
        "label",
        null,
        t("Text color"),
        createElement("input", { type: "color", defaultValue: "#ffffff" }),
      ),
      { foreground: "#ffffff" },
      () => {},
    );
    const markup = renderToStaticMarkup(result);
    assert.match(markup, /data-theme-override="true"/);
    assert.match(markup, /Personalización del elemento/);
    assert.match(markup, /Restablecer Color del texto al tema/);
    assert.equal(themeFieldLabel("foreground"), "Color del texto");
    assert.equal(themeFieldLabel("fontWeight"), "Grosor de fuente");
  } finally {
    setLanguage("en");
    if (oldDocument) Object.defineProperty(globalThis, "document", oldDocument);
    else Reflect.deleteProperty(globalThis, "document");
    if (oldLocation) Object.defineProperty(globalThis, "location", oldLocation);
    else Reflect.deleteProperty(globalThis, "location");
  }
});
