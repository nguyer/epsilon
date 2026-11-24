// Development-only in-memory UI fixture; no real API requests or data changes.
import React from "react";
import { createRoot } from "react-dom/client";
import { MediaPicker } from "../src/slides/MediaPicker";
import "../src/slides/appearance.css";
import { MediaLibrary } from "../src/MediaLibrary";
import { AuthGate } from "../src/auth";
import "../src/style.css";
import "../src/platform.css";
const keys = [
  "church.offline.account",
  "church.auth.logoutPending",
  "church.language",
  "church.route/media",
];
const saved = keys.map((key) => [key, localStorage.getItem(key)] as const);
const prior = sessionStorage.getItem("church.slides.session");
window.addEventListener(
  "pagehide",
  () => {
    for (const [key, value] of saved)
      value === null
        ? localStorage.removeItem(key)
        : localStorage.setItem(key, value);
    prior === null
      ? sessionStorage.removeItem("church.slides.session")
      : sessionStorage.setItem("church.slides.session", prior);
  },
  { once: true },
);
const picker = new URLSearchParams(location.search).has("picker");
history.replaceState(null, "", "/media");
const folders = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    name: "Backgrounds",
    parentId: null as string | null,
  },
];
let assets = [
  {
    id: "22222222-2222-4222-8222-222222222222",
    name: "Welcome loop.mp4",
    kind: "video",
    bytes: 12000000,
    folderId: null as string | null,
  },
];
let items: any[] = [
  {
    id: "33333333-3333-4333-8333-333333333333",
    kind: "resource",
    name: "Click.wav",
    context: "Example song · Default",
    deletedAt: new Date().toISOString(),
  },
];
window.fetch = async (input, init) => {
  const url = new URL(String(input), location.origin),
    method = init?.method ?? "GET",
    body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
  if (url.pathname === "/api/auth/me")
    return Response.json({
      id: "media-fixture",
      name: "Media tester",
      userType: "User",
      appAccess: ["media", "songs"],
      language: "en",
      defaultLanguage: "en",
      token: "memory-only",
    });
  if (url.pathname === "/api/media/folders" && method === "GET")
    return Response.json(folders);
  if (url.pathname === "/api/media/folders" && method === "POST") {
    const row = { ...body, id: crypto.randomUUID() };
    folders.push(row);
    return Response.json(row);
  }
  if (url.pathname === "/api/media" && method === "GET") {
    const folder = url.searchParams.get("folderId");
    return Response.json({
      folders: folders.filter((f) => f.parentId === folder),
      assets: assets.filter((a) => a.folderId === folder),
      breadcrumbs: folder ? folders.filter((f) => f.id === folder) : [],
    });
  }
  if (url.pathname === "/api/media/trash" && method === "GET")
    return Response.json({ items, pending: 0 });
  if (url.pathname === "/api/media/items/move") {
    for (const item of body.items) {
      const row =
        item.kind === "folder"
          ? folders.find((f) => f.id === item.id)
          : assets.find((a) => a.id === item.id);
      if (row)
        Object.assign(
          row,
          item.kind === "folder"
            ? { parentId: body.folderId }
            : { folderId: body.folderId },
        );
    }
    return Response.json({ updated: body.items.length });
  }
  if (url.pathname === "/api/media/items/trash") {
    for (const item of body.items) {
      const row =
        item.kind === "folder"
          ? folders.find((f) => f.id === item.id)
          : assets.find((a) => a.id === item.id);
      if (row)
        items.push({
          ...row,
          kind: item.kind,
          deletedAt: new Date().toISOString(),
          context: "",
        });
      assets = assets.filter(
        (a) => !(item.kind === "media" && item.id === a.id),
      );
    }
    return Response.json({ updated: body.items.length });
  }
  if (url.pathname === "/api/media/trash/delete") {
    items = items.filter(
      (i) =>
        !body.items.some(
          (target: any) => target.id === i.id && target.kind === i.kind,
        ),
    );
    return Response.json({
      removed: body.items.length,
      blocked: [],
      pending: 0,
    });
  }
  if (url.pathname === "/api/media/trash/empty") {
    items = [];
    return Response.json({ removed: 1, blocked: [], pending: 0 });
  }
  if (url.pathname.endsWith("/restore")) {
    const id = url.pathname.split("/").at(-2);
    items = items.filter((t) => t.id !== id);
    return Response.json({ restored: true });
  }
  const asset = assets.find(
    (a) => url.pathname === `/api/media/assets/${a.id}`,
  );
  if (asset && method === "PATCH") {
    Object.assign(asset, body);
    return Response.json(asset);
  }
  if (asset && method === "DELETE") {
    assets = assets.filter((a) => a.id !== asset.id);
    items.push({
      ...asset,
      kind: "media",
      deletedAt: new Date().toISOString(),
      context: "",
    });
    return Response.json({ id: asset.id });
  }
  throw new Error("Fixture blocked request: " + method + " " + url.pathname);
};
createRoot(document.getElementById("root")!).render(
  <AuthGate>
    {picker ? (
      <div className="slides-app" data-appearance="dark">
        <MediaPicker token="memory-only" choose={() => {}} close={() => {}} />
      </div>
    ) : (
      <MediaLibrary />
    )}
  </AuthGate>,
);
