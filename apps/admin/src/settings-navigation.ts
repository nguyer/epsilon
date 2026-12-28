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

// Direct links need a workspace behind settings and, on phones, a menu behind the selected section.
export function ensureSettingsHistory(
  app: SettingsApp,
  chosen: SettingsSection | undefined,
  small: boolean,
) {
  if (history.state?.globalSettings) return;
  const menu = "/" + app;
  writeRoute("/");
  openAppRoute(menu + (!small && chosen ? "?section=" + chosen : ""));
  if (small && chosen) openAppRoute(menu + "?section=" + chosen);
}
