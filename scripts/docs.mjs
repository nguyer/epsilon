import { marked } from "marked";
import {
  readFileSync as read,
  writeFileSync as write,
  mkdirSync,
  existsSync,
  copyFileSync,
  cpSync,
} from "node:fs";
const output = "dist/docs";
const source = "docs/guide";
const release = process.argv[2];
const tag = process.argv[3];
if (!!release !== !!tag)
  throw Error("Provide both the release guide directory and its tag");
const escape = (s) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
function load(dir, english) {
  const spanish = !!english;
  const directory = spanish ? dir + "/es-419" : dir;
  const ui = spanish ? JSON.parse(read(directory + "/ui.json", "utf8")) : {};
  const t = (key) => {
    if (spanish && !ui[key]) throw Error("Missing Spanish label " + key);
    return escape(spanish ? ui[key] : key);
  };
  const groups = JSON.parse(read(dir + "/nav.json", "utf8"));
  const pages = Object.entries(groups).flatMap(([group, ids]) =>
    ids.map((id) => {
      const md = read(directory + "/" + id + ".md", "utf8");
      const original = english?.pages.find((p) => p.id === id);
      const title = md.match(/^# (.+)/)[1];
      if (md.match(/^# /gm)?.length !== 1 || /^###/m.test(md))
        throw Error("Use one title and level-two sections in " + id);
      const toc = [],
        images = new Set();
      const renderer = new marked.Renderer();
      renderer.heading = ({ depth, text }) => {
        // Share anchors between translations so language changes retain the current section.
        const anchor =
          original?.toc[toc.length]?.anchor ??
          text
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/-$/, "");
        if (toc.some((h) => h.anchor === anchor))
          throw Error("Duplicate heading " + text);
        toc.push({ text, anchor });
        return `<h${depth} id="${anchor}">${escape(text)}</h${depth}>`;
      };
      renderer.image = ({ href, text }) => {
        if (!/^images\/[a-z0-9-]+\.jpg$/.test(href)) throw Error(href);
        images.add(href);
        return `<a class="zoom" href="${href}"><img src="${href}" alt="${escape(text)}" width="1232" height="780" loading="${images.size === 1 ? "eager" : "lazy"}"><span>${escape(text)}</span></a>`;
      };
      const html = marked.parse(
        md.replace(/\]\(([\w-]+)\.md(?=[)#])/g, "]($1.html"),
        { renderer },
      );
      if (
        original &&
        (toc.length !== original.toc.length ||
          [...images].sort().join() !== [...original.images].sort().join())
      )
        throw Error("Check translated sections and screenshots for " + id);
      return { id, group, title, html, toc, images, md };
    }),
  );
  for (const page of pages)
    for (const [, dest, hash] of page.html.matchAll(
      /href="([\w-]+)\.html(?:#([^"]+))?"/g,
    )) {
      const target = pages.find((p) => p.id === dest);
      if (!target || (hash && !target.toc.some((t) => t.anchor === hash)))
        throw Error("Broken link from " + page.id + " to " + dest + " " + hash);
    }
  return { groups, pages, dir: directory, t, spanish };
}
function edition(dir) {
  const en = load(dir);
  return { en, es: existsSync(dir + "/es-419/ui.json") ? load(dir, en) : null };
}
const latest = edition(source);
if (!latest.es) throw Error("Missing Spanish guide");
const stable = release ? edition(release) : null;
function build(edition, base, isRelease, language) {
  const book = edition[language];
  if (!book) return;
  const { groups, pages, dir, t, spanish } = book;
  const other = (isRelease ? latest : stable)?.[language];
  const folder = base + (spanish ? "/es-419" : "");
  const assets = spanish ? "../" : "";
  mkdirSync(folder + "/images", { recursive: true });
  if (!spanish) {
    cpSync("apps/admin/public/assets/fonts/inter", folder + "/inter", {
      recursive: true,
    });
    for (const file of ["guide.css", "guide.js"])
      copyFileSync("docs/" + file, folder + "/" + file);
  }
  const index = pages.flatMap(({ id, title, md, toc }) =>
    md.split(/^## /m).map((part, i) => ({
      label: title + (i ? " › " + toc[i].text : ""),
      link: id + ".html" + (i ? "#" + toc[i].anchor : ""),
      body: part.replace(/\[[^\]]*\]\([^)]*\)/g, "").replace(/\s+/g, " "),
    })),
  );
  write(folder + "/search.js", "window.sections=" + JSON.stringify(index));
  pages.forEach(({ id, title, html, toc, group, images }, i) => {
    for (const image of images)
      copyFileSync(dir + "/" + image, folder + "/" + image);
    const alt = other?.pages.some((p) => p.id === id) ? id : "index";
    const target = (spanish ? "es-419/" : "") + alt + ".html";
    const nav = Object.keys(groups)
      .map(
        (g) =>
          `<h3>${t(g)}</h3>` +
          pages
            .filter((p) => p.group === g)
            .map(
              (p) =>
                `<a href="${p.id}.html" ${id === p.id ? 'aria-current="page"' : ""}>${p.id === "index" ? t("User guide") : escape(p.title)}</a>`,
            )
            .join(""),
      )
      .join("");
    const adjacent = (p, label) =>
      p
        ? `<a href="${p.id}.html"><small>${label}</small>${p.id === "index" ? t("User guide") : escape(p.title)}</a>`
        : "<span></span>";
    write(
      folder + "/" + id + ".html",
      `<!doctype html>
<html lang="${spanish ? "es-419" : "en"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(title)} · Epsilon ${t("Docs")}</title><link rel="preload" href="${assets}inter/InterVariable.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="${assets}inter/inter.css"><link rel="stylesheet" href="${assets}guide.css"><script defer src="search.js"></script><script defer src="${assets}guide.js"></script></head>
<body><a href="#main" class="skip">${t("Skip to content")}</a>
<header><div><button id="menu" aria-expanded="false" aria-controls="sidebar" aria-label="${t("Toggle navigation")}">☰</button>
<a href="index.html" class="brand"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M6 3h14v18H6C2 21 2 16 6 16h14M3 18.5V6c0-2 1-3 3-3v13M13 6.5v6M11 8.5h4"/></svg>εpsilon <span>${t("Docs")}</span></a>
<select aria-label="${t("Documentation version")}"><option ${stable && (isRelease || other) ? "" : "disabled"} ${isRelease ? "selected" : ""} value="${assets}../${target}">${stable ? t("Latest release") + " · " + escape(tag) : t("No release yet")}</option><option ${isRelease ? "" : "selected"} value="${assets}latest/${target}">${t("Latest commit")}</option></select>
<button id="find" aria-label="${t("Search docs")}"><svg width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M15 15l6 6"/></svg><span>${t("Search docs")}</span><kbd>Ctrl K</kbd></button>
<a class="repo" href="https://github.com/nguyer/epsilon">GitHub ↗</a>
<select id="language" aria-label="${t("Language")}"><option lang="en" value="${assets}${id}.html" ${spanish ? "" : "selected"}>English</option><option lang="es-419" value="es-419/${id}.html" ${spanish ? "selected" : ""} ${edition.es ? "" : "disabled"}>Español (Latinoamérica)</option></select></div></header>
<div class="layout"><nav id="sidebar" aria-label="${t("Guide")}">${nav}</nav>
<main id="main" class="${id === "index" ? "home" : ""}"><small>${t(group)}</small>${html}<footer>${adjacent(pages[i - 1], "← " + t("Previous"))}${adjacent(pages[i + 1], t("Next") + " →")}</footer></main>
<aside><h3>${t("On this page")}</h3>${toc
        .slice(1)
        .map((h) => `<a href="#${h.anchor}">${escape(h.text)}</a>`)
        .join("")}</aside></div>
<dialog id="search" aria-label="${t("Search docs")}"><form method="dialog"><input type="search" placeholder="${t("Search this version")}" aria-label="${t("Search this version")}"><button>${t("Close")}</button></form><div id="results" data-empty="${t("No matches. Try a shorter search.")}"></div></dialog>
<dialog id="viewer" aria-label="${t("Screenshot")}"><form method="dialog"><button>${t("Close")}</button></form><img alt=""></dialog></body></html>`,
    );
  });
  console.log(folder, pages.length, "pages");
}
for (const language of ["en", "es"]) {
  build(stable ?? latest, output, !!stable, language);
  build(latest, output + "/latest", false, language);
}
