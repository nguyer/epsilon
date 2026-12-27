import { appStorage } from "./platform/preferences";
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
  return (
    path === "/" ||
    /^\/(charts|slides|plans|songs|media|people)(?:\/|$)/.test(path)
  );
}

export function appLinkProps(path: string, offline: boolean) {
  return offline && !supportsOfflineRoute(path)
    ? { role: "link", "aria-disabled": true as const }
    : { href: appHref(path) };
}

export const appNavigationEvent = "epsilon-app-navigation";

export function appLinkTarget(
  event: MouseEvent<HTMLAnchorElement>,
  offline: boolean,
) {
  return !event.defaultPrevented &&
    event.button === 0 &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    !event.altKey &&
    event.currentTarget.origin === location.origin &&
    (!event.currentTarget.target || event.currentTarget.target === "_self") &&
    !event.currentTarget.hasAttribute("download") &&
    (!offline || supportsOfflineRoute(event.currentTarget.pathname))
    ? event.currentTarget.pathname +
        event.currentTarget.search +
        event.currentTarget.hash
    : null;
}

// Keep a position for same-document entries so Back can be restored when
// an editor needs to save or ask what to do with a draft.
export type AppLeaveGuard = {
  hasChanges: () => boolean;
  beforeLeave: () => Promise<boolean>;
  protectHistory?: boolean;
};

export function routePosition(
  state: { epsilonRoutePosition?: number } | null = history.state,
): number {
  return state?.epsilonRoutePosition ?? 0;
}

let currentPosition = typeof history === "undefined" ? 0 : routePosition();

export function activeRoutePosition() {
  return currentPosition;
}

export function acceptRoutePosition(position: number) {
  currentPosition = position;
}

function pushRoute(path: string) {
  history.pushState({ epsilonRoutePosition: routePosition() + 1 }, "", path);
  acceptRoutePosition(routePosition());
}

export function globalSettingsApp(route: string) {
  const path = route.split(/[?#]/)[0].replace(/\/$/, "");
  return path === "/account"
    ? "account"
    : path === "/settings"
      ? "settings"
      : null;
}

export function openAppRoute(path: string, mode: "push" | "replace" = "push") {
  if (path === location.pathname + location.search + location.hash) return;
  const app = globalSettingsApp(path);
  const previousApp = globalSettingsApp(location.pathname);
  const previous = history.state?.globalSettings;
  const workspace = previousApp
    ? (previous?.workspace ?? "/")
    : location.pathname + location.search + location.hash;
  if (mode === "replace") writeRoute(path);
  else pushRoute(path);
  if (app)
    history.replaceState(
      {
        ...history.state,
        globalSettings: {
          workspace,
          depth:
            app === previousApp
              ? mode === "push"
                ? (previous?.depth ?? 1) + 1
                : (previous?.depth ?? 1)
              : 1,
        },
      },
      "",
    );
  window.dispatchEvent(new CustomEvent(appNavigationEvent, { detail: mode }));
}

export function followAppLink(
  event: MouseEvent<HTMLAnchorElement>,
  offline: boolean,
) {
  const path = appLinkTarget(event, offline);
  if (!path) return;
  event.preventDefault();
  openAppRoute(path);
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
// Reader callbacks and pending song loads can finish while React is
// transitioning away from Charts. Never replace the destination's history entry.
export function writeChartRoute(
  path: string,
  values?: Parameters<typeof writeRoute>[1],
) {
  if (!/^\/charts(?:\/(?:songs|services)(?:\/|$)|\/?$)/.test(location.pathname))
    return;
  writeRoute(path, values);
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
    if (mode === "push") pushRoute(target);
    else
      history.replaceState(
        { epsilonRoutePosition: routePosition() },
        "",
        target,
      );
  }
  const app = apps.find(
    (a) => url.pathname === a.path || url.pathname.startsWith(a.path + "/"),
  );
  try {
    if (app) appStorage().setItem(`church.route${app.path}`, target);
  } catch {
    /* Storage is optional. */
  }
}
export function appHref(path: string) {
  if (["/plans", "/songs", "/media", "/people", "/settings"].includes(path))
    return path;
  try {
    const oldPath = (
      {
        "/charts": "/music-stand",
      } as Record<string, string>
    )[path];
    const stored =
      appStorage().getItem(`church.route${path}`) ??
      (oldPath ? appStorage().getItem(`church.route${oldPath}`) : null);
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
  // Keep bookmarks to the old app settings and account appearance screens working.
  const section = url.searchParams.get("section");
  if (
    /^\/(?:charts|slides)(?:\/(?:songs|services)\/[0-9a-f-]{36})?\/settings\/?$/.test(
      url.pathname,
    ) ||
    (url.pathname === "/account" &&
      (url.searchParams.has("app") || section === "appearance"))
  ) {
    const target =
      section === "offline"
        ? "storage"
        : section === "outputs" || section === "pedals" || section === "audio"
          ? section
          : "display";
    return "/account?section=" + target;
  }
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
