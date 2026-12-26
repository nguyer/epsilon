import { openAppRoute, writeRoute } from "./routes";
import { createContext, useContext } from "react";
export const settingsSections = {
  account: [
    "profile",
    "password",
    "display",
    "preferences",
    "audio",
    "pedals",
    "outputs",
    "storage",
    "connections",
  ],
  settings: ["data-management", "appearance", "language-location", "security"],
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
export function useWorkspaceSettings(app: WorkspaceSettingsApp) {
  const slot = useContext(SettingsSlotContext);
  return slot?.app === app ? slot : null;
}

// A phone needs a menu entry behind its initial detail page. Mark that entry
// explicitly so Back never redirects the admin straight into Data Management.
export function ensureSettingsHistory(
  app: SettingsApp,
  chosen: SettingsSection | undefined,
  small: boolean,
) {
  const systemPhone = small && app === "settings";
  const menu = systemPhone ? "/settings?menu" : "/" + app;
  if (!history.state?.globalSettings) {
    const showMenu =
      systemPhone && new URLSearchParams(location.search).has("menu");
    writeRoute("/");
    openAppRoute(menu + (!small && chosen ? "?section=" + chosen : ""));
    const detail =
      chosen ??
      (systemPhone && !showMenu ? settingsSections.settings[0] : undefined);
    if (small && detail) openAppRoute("/" + app + "?section=" + detail);
  } else if (systemPhone && !location.search) {
    openAppRoute(menu, "replace");
    openAppRoute("/settings?section=" + settingsSections.settings[0]);
  }
}
