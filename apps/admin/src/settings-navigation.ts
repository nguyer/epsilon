import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { routeId, writeRoute } from "./routes";

export const settingsSections = {
  charts: ["display", "audio", "pedals", "offline"],
  slides: ["display", "audio", "outputs", "offline"],
  account: [
    "profile",
    "password",
    "appearance",
    "preferences",
    "charts",
    "slides",
    "storage",
    "connections",
  ],
  settings: ["appearance", "data-management", "language-location", "security"],
} as const;
export type SettingsApp = keyof typeof settingsSections;
export type SettingsSection = (typeof settingsSections)[SettingsApp][number];

export type WorkspaceSettingsApp = "charts" | "slides";

export type SettingsSlot = {
  app: WorkspaceSettingsApp;
  page: SettingsSection;
  target: HTMLDivElement;
};
export const SettingsSlotContext = createContext<SettingsSlot | null>(null);
export type SettingsPanelNavigation = {
  open: boolean;
  page: SettingsSection;
  detail: boolean;
  choose: (page: SettingsSection) => void;
  back: () => void;
  embedded?: true | HTMLDivElement;
};
export function embeddedNavigation(
  page: SettingsSection,
  embedded: true | HTMLDivElement = true,
): SettingsPanelNavigation {
  return {
    open: true,
    page,
    detail: true,
    embedded,
    choose: () => {},
    back: () => {},
  };
}

type Depth = 0 | 1 | 2;
type RouteValues = Record<string, string | number | null | undefined>;

function atSettings(app: WorkspaceSettingsApp) {
  const parts = location.pathname.split("/").filter(Boolean);
  return (
    parts[0] === app &&
    parts.at(-1) === "settings" &&
    (parts.length === 2 ||
      !!routeId(app) ||
      (app === "charts" && !!routeId(app, "songs")))
  );
}
function entryDepth(app: WorkspaceSettingsApp): Depth {
  const entry = history.state?.appSettings;
  const depth =
    entry?.app === app
      ? entry.depth
      : app === "charts"
        ? history.state?.chartsSettingsDepth
        : 0;
  return depth === 1 || depth === 2 ? depth : 0;
}
function params(): RouteValues {
  return Object.fromEntries(new URLSearchParams(location.search));
}
function sectionFromRoute(app: WorkspaceSettingsApp): SettingsSection | null {
  const value = new URLSearchParams(location.search).get("section");
  return settingsSections[app].find((section) => section === value) ?? null;
}
function settingsEntry(
  app: WorkspaceSettingsApp,
  values: RouteValues,
  depth: 1 | 2,
  mode: "replace" | "push",
) {
  const { service, ...rest } = values;
  const id =
    typeof service === "string" && /^[0-9a-f-]{36}$/.test(service)
      ? service
      : null;
  if (app === "slides" && id)
    writeRoute("/slides/services/" + id + "/settings", rest, mode);
  else writeRoute("/" + app + "/settings", values, mode);
  history.replaceState({ ...history.state, appSettings: { app, depth } }, "");
}

export function useSettingsNavigation(
  app: WorkspaceSettingsApp,
  small: boolean,
) {
  const [view, setView] = useState(() => ({
    open: atSettings(app),
    page: sectionFromRoute(app) ?? ("display" as SettingsSection),
    detail:
      entryDepth(app) === 2 ||
      (entryDepth(app) === 0 && !!sectionFromRoute(app)),
  }));
  const lastDepth = useRef<Depth>(entryDepth(app));
  const freshContext = useRef(false);
  const busy = useRef(false);
  const controls = useRef({ small });
  controls.current = { small };
  const slot = useContext(SettingsSlotContext);

  useLayoutEffect(() => {
    if (atSettings(app) && !entryDepth(app)) {
      // A direct bookmark still needs a workspace entry and, on a phone, a menu
      // entry so the two Back buttons follow the same history.
      const values = params();
      values.service ??= routeId(app) || undefined;
      if (app === "charts") values.song ??= routeId(app, "songs") || undefined;
      const section = sectionFromRoute(app);
      const id = values.service || values.song;
      const workspace =
        typeof id === "string" && /^[0-9a-f-]{36}$/.test(id)
          ? "/" + app + "/" + (values.service ? "services/" : "songs/") + id
          : "/" + app;
      writeRoute(workspace, {
        item: values.item,
        arrangement: values.arrangement,
        document: values.document,
        page: values.page,
        slide: values.slide,
      });
      const drillDown = controls.current.small && !!section;
      settingsEntry(
        app,
        { ...values, section: drillDown ? null : section },
        1,
        "push",
      );
      if (drillDown) settingsEntry(app, { ...values, section }, 2, "push");
      lastDepth.current = entryDepth(app);
      setView((previous) => ({ ...previous, detail: lastDepth.current === 2 }));
    }

    function sync() {
      const open = atSettings(app);
      const depth = open ? entryDepth(app) : 0;
      const previousDepth = lastDepth.current;
      lastDepth.current = depth;
      if (
        open &&
        !controls.current.small &&
        previousDepth === 2 &&
        depth === 1
      ) {
        // A phone may have opened this detail page before the viewport grew.
        // On a larger screen the settings menu is already visible.
        history.back();
        return;
      }
      busy.current = false;
      if (location.pathname.split("/")[1] !== app) return;
      const section = open ? sectionFromRoute(app) : null;
      if (freshContext.current) {
        if (open)
          settingsEntry(app, { section }, depth === 2 ? 2 : 1, "replace");
        else {
          writeRoute("/" + app);
          freshContext.current = false;
        }
      } else {
        // Record the navigated entry as the app's bookmark without changing it.
        const url = new URL(location.href);
        writeRoute(url.pathname, params());
      }
      setView((previous) => ({
        open,
        page: section ?? (open && !previous.open ? "display" : previous.page),
        detail: depth === 2,
      }));
    }
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [app]);

  return {
    ...(slot?.app === app ? embeddedNavigation(slot.page, slot.target) : view),
    choose(page: SettingsSection) {
      const detail = controls.current.small;
      const depth = detail || lastDepth.current === 2 ? 2 : 1;
      settingsEntry(
        app,
        {
          ...params(),
          ...(app === "slides"
            ? { service: routeId(app) || params().service }
            : {}),
          section: page,
        },
        depth,
        detail ? "push" : "replace",
      );
      lastDepth.current = depth;
      setView({ open: true, page, detail: depth === 2 });
    },
    back() {
      if (busy.current) return;
      busy.current = true;
      const depth = controls.current.small ? 1 : lastDepth.current || 1;
      history.go(-depth);
    },
    clearChart() {
      freshContext.current = true;
      if (slot?.app === app) return;
      settingsEntry(
        app,
        { section: sectionFromRoute(app) },
        lastDepth.current === 2 ? 2 : 1,
        "replace",
      );
    },
  };
}
