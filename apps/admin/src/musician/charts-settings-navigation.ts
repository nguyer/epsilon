import { useLayoutEffect, useRef, useState } from "react";
import { routeId, writeRoute } from "../routes";

export const chartsSettingsSections = [
  "display",
  "audio",
  "pedals",
  "offline",
] as const;
export type ChartsSettingsSection = (typeof chartsSettingsSections)[number];

const path = "/charts/settings";
type Depth = 0 | 1 | 2;
type RouteValues = Record<string, string | number | null | undefined>;

function atSettings() {
  return /^\/charts(?:\/(?:services|songs)\/[0-9a-f-]{36})?\/settings\/?$/.test(
    location.pathname,
  );
}
function entryDepth(): Depth {
  const depth = history.state?.chartsSettingsDepth;
  return depth === 1 || depth === 2 ? depth : 0;
}
function params(): RouteValues {
  return Object.fromEntries(new URLSearchParams(location.search));
}
function sectionFromRoute(): ChartsSettingsSection | null {
  const value = new URLSearchParams(location.search).get("section");
  return chartsSettingsSections.find((section) => section === value) ?? null;
}
function settingsEntry(
  values: RouteValues,
  depth: 1 | 2,
  mode: "replace" | "push",
) {
  writeRoute(path, values, mode);
  history.replaceState({ ...history.state, chartsSettingsDepth: depth }, "");
}

export function useChartsSettingsNavigation(
  small: boolean,
  restoreFocus: () => void,
) {
  const [view, setView] = useState(() => ({
    open: atSettings(),
    page: sectionFromRoute() ?? ("display" as ChartsSettingsSection),
    detail: entryDepth() === 2 || (entryDepth() === 0 && !!sectionFromRoute()),
  }));
  const lastDepth = useRef<Depth>(entryDepth());
  const freshContext = useRef(false);
  const busy = useRef(false);
  const controls = useRef({ small, restoreFocus });
  controls.current = { small, restoreFocus };

  useLayoutEffect(() => {
    if (atSettings() && !entryDepth()) {
      // A direct bookmark still needs a Charts entry and, on a phone, a menu
      // entry so the two Back buttons follow the same history.
      const values = params();
      values.service ??= routeId("charts");
      values.song ??= routeId("charts", "songs");
      const section = sectionFromRoute();
      const id = values.service || values.song;
      const chart =
        typeof id === "string" && /^[0-9a-f-]{36}$/.test(id)
          ? "/charts/" + (values.service ? "services/" : "songs/") + id
          : "/charts";
      writeRoute(chart, {
        item: values.item,
        arrangement: values.arrangement,
        document: values.document,
        page: values.page,
      });
      const drillDown = controls.current.small && !!section;
      settingsEntry(
        { ...values, section: drillDown ? null : section },
        1,
        "push",
      );
      if (drillDown) settingsEntry({ ...values, section }, 2, "push");
      lastDepth.current = entryDepth();
      setView((previous) => ({ ...previous, detail: lastDepth.current === 2 }));
    }

    function sync() {
      const open = atSettings();
      const depth = open ? entryDepth() : 0;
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
      if (!location.pathname.startsWith("/charts")) return;
      const section = open ? sectionFromRoute() : null;
      if (freshContext.current) {
        if (open) settingsEntry({ section }, depth === 2 ? 2 : 1, "replace");
        else {
          writeRoute("/charts");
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
      if (!open && previousDepth) controls.current.restoreFocus();
    }
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);

  return {
    ...view,
    show(values: RouteValues) {
      freshContext.current = false;
      settingsEntry(values, 1, "push");
      lastDepth.current = 1;
      setView({ open: true, page: "display", detail: false });
    },
    choose(page: ChartsSettingsSection) {
      const detail = controls.current.small;
      const depth = detail || lastDepth.current === 2 ? 2 : 1;
      settingsEntry(
        { ...params(), section: page },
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
      settingsEntry(
        { section: sectionFromRoute() },
        lastDepth.current === 2 ? 2 : 1,
        "replace",
      );
    },
  };
}
