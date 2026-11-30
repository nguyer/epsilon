import type { MouseEvent } from "react";
import { t as tr } from "./i18n";
export const apps = [
  {
    get name() {
      return tr("Plans");
    },
    path: "/plans",
    icon: "calendar",
  },
  {
    get name() {
      return tr("Slides");
    },
    path: "/slides",
    icon: "slides",
  },
  {
    get name() {
      return tr("Media");
    },
    path: "/media",
    icon: "media",
  },
  {
    get name() {
      return tr("Songs");
    },
    path: "/songs",
    icon: "music",
  },
  {
    get name() {
      return tr("Charts");
    },
    path: "/charts",
    icon: "book",
  },
  {
    get name() {
      return tr("People");
    },
    path: "/people",
    icon: "user",
  },
] as const;
export function supportsOfflineRoute(path: string) {
  return path === "/" || /^\/(charts|slides)(?:\/|$)/.test(path);
}

export function appLinkProps(path: string, offline: boolean) {
  return offline && !supportsOfflineRoute(path)
    ? { role: "link", "aria-disabled": true as const }
    : { href: appHref(path) };
}

export const offlineNavigationEvent = "epsilon-offline-navigation";

export function offlineLinkTarget(
  event: MouseEvent<HTMLAnchorElement>,
  offline: boolean,
) {
  return offline &&
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    !event.altKey &&
    event.currentTarget.origin === location.origin &&
    supportsOfflineRoute(event.currentTarget.pathname)
    ? event.currentTarget.pathname +
        event.currentTarget.search +
        event.currentTarget.hash
    : null;
}

export function openOfflineRoute(path: string) {
  history.pushState(null, "", path);
  window.dispatchEvent(new Event(offlineNavigationEvent));
}

export function followOfflineLink(
  event: MouseEvent<HTMLAnchorElement>,
  offline: boolean,
) {
  const path = offlineLinkTarget(event, offline);
  if (!path) return;
  event.preventDefault();
  openOfflineRoute(path);
}

export function routeId(
  section: string,
  part: "services" | "songs" = "services",
) {
  const pattern =
    part === "songs"
      ? new RegExp(
          `^/${section === "songs" ? "songs" : section + "/songs"}/([0-9a-f-]{36})(?:/|$)`,
        )
      : new RegExp(`^/${section}/services/([0-9a-f-]{36})(?:/|$)`);
  return pattern.exec(location.pathname)?.[1] ?? "";
}
export function writeRoute(
  path: string,
  values: Record<string, string | number | null | undefined> = {},
  mode: "replace" | "push" = "replace",
) {
  const url = new URL(path, location.origin);
  for (const [key, value] of Object.entries(values))
    if (value !== null && value !== undefined && value !== "")
      url.searchParams.set(key, String(value));
  const target = url.pathname + url.search;
  if (target !== location.pathname + location.search) {
    if (mode === "push") history.pushState(null, "", target);
    else history.replaceState(null, "", target);
  }
  const app = apps.find(
    (a) => url.pathname === a.path || url.pathname.startsWith(a.path + "/"),
  );
  try {
    if (app) localStorage.setItem(`church.route${app.path}`, target);
  } catch {
    /* Storage is optional. */
  }
}
export function appHref(path: string) {
  try {
    const oldPath = (
      {
        "/plans": "/planning",
        "/charts": "/music-stand",
        "/people": "/admin",
      } as Record<string, string>
    )[path];
    const stored =
      localStorage.getItem(`church.route${path}`) ??
      (oldPath ? localStorage.getItem(`church.route${oldPath}`) : null);
    const saved = stored
      ? canonicalRoute(new URL(stored, location.origin))
      : null;
    if (
      saved &&
      (saved === path ||
        saved.startsWith(path + "/") ||
        saved.startsWith(path + "?")) &&
      !saved.includes("\\")
    )
      return saved;
  } catch {
    /* Use the app root. */
  }
  return path;
}
export function canonicalRoute(url: URL) {
  if (url.pathname === "/index.html") return "/" + url.search;
  for (const [oldPath, newPath] of [
    ["/planning", "/plans"],
    ["/music-stand", "/charts"],
    ["/admin", "/people"],
  ]) {
    if (url.pathname === oldPath || url.pathname.startsWith(oldPath + "/"))
      return newPath + url.pathname.slice(oldPath.length) + url.search;
  }
  const screen = url.searchParams.get("screen");
  if (url.pathname === "/" && screen && /^[0-9a-f-]{36}$/.test(screen))
    return `/slides/services/${screen}/audience`;
  if (url.pathname === "/")
    return url.searchParams.has("slides")
      ? "/slides"
      : url.searchParams.has("musician")
        ? "/charts"
        : url.pathname + url.search;
  return url.pathname + url.search;
}
