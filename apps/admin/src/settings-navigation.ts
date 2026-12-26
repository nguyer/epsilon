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
export function useWorkspaceSettings(app: WorkspaceSettingsApp) {
  const slot = useContext(SettingsSlotContext);
  return slot?.app === app ? slot : null;
}
