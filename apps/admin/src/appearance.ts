import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import type { AccountAppearancePreferences } from "@church/music-model";
import { chartsLightModeKey } from "./browser-setting";

export type Appearance = "light" | "dark";
export type ThemeMode = AccountAppearancePreferences["theme"];
export type WorkspaceThemeMode = ThemeMode | "epsilon";
type Workspace = "charts" | "slides";

const workspaceKeys = {
  charts: "church.charts.appearance",
  slides: "church.slides.appearance",
};
const systemQuery = "(prefers-color-scheme: dark)";
const themeEvent = "epsilon-workspace-theme";

export function readWorkspaceTheme(
  storage: Pick<Storage, "getItem">,
  app: Workspace,
): WorkspaceThemeMode {
  try {
    const saved = storage.getItem(workspaceKeys[app]);
    if (
      saved === "light" ||
      saved === "dark" ||
      saved === "system" ||
      saved === "epsilon"
    )
      return saved;
    if (app === "charts" && storage.getItem(chartsLightModeKey) === "true")
      return "light";
  } catch {}
  return "dark";
}

export function saveWorkspaceTheme(
  storage: Pick<Storage, "setItem">,
  app: Workspace,
  mode: WorkspaceThemeMode,
) {
  try {
    storage.setItem(workspaceKeys[app], mode);
    return true;
  } catch {
    return false;
  }
}

export function resolveTheme(
  mode: WorkspaceThemeMode,
  system: Appearance,
  account: Appearance,
): Appearance {
  return mode === "system" ? system : mode === "epsilon" ? account : mode;
}

function systemAppearance(): Appearance {
  return typeof matchMedia !== "undefined" && matchMedia(systemQuery).matches
    ? "dark"
    : "light";
}
function subscribeToSystem(callback: () => void) {
  if (typeof matchMedia === "undefined") return () => {};
  const media = matchMedia(systemQuery);
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}
export function useSystemAppearance() {
  return useSyncExternalStore<Appearance>(
    subscribeToSystem,
    systemAppearance,
    () => "light",
  );
}

export function useWorkspaceTheme(app: Workspace) {
  const read = () =>
    readWorkspaceTheme({ getItem: (key) => localStorage.getItem(key) }, app);
  const [mode, setMode] = useState(read);
  const [saved, setSaved] = useState(true);
  useEffect(() => {
    const stored = (event: StorageEvent) => {
      if (
        !event.key ||
        event.key === workspaceKeys[app] ||
        event.key === chartsLightModeKey
      )
        setMode(
          readWorkspaceTheme(
            { getItem: (key) => localStorage.getItem(key) },
            app,
          ),
        );
    };
    const changed = (event: Event) => {
      const detail = (
        event as CustomEvent<{ app: Workspace; mode: WorkspaceThemeMode }>
      ).detail;
      if (detail.app === app) setMode(detail.mode);
    };
    window.addEventListener("storage", stored);
    window.addEventListener(themeEvent, changed);
    return () => {
      window.removeEventListener("storage", stored);
      window.removeEventListener(themeEvent, changed);
    };
  }, [app]);

  function change(next: WorkspaceThemeMode) {
    setMode(next);
    setSaved(
      saveWorkspaceTheme(
        { setItem: (key, value) => localStorage.setItem(key, value) },
        app,
        next,
      ),
    );
    window.dispatchEvent(
      new CustomEvent(themeEvent, { detail: { app, mode: next } }),
    );
  }
  return { mode, saved, change };
}

export function defaultAccent(appearance: Appearance) {
  return appearance === "dark" ? "#00c8c8" : "#006464";
}

export function accentStyle(accent: string | null): CSSProperties | undefined {
  if (!accent) return undefined;
  const rgb = [1, 3, 5].map(
    (index) => parseInt(accent.slice(index, index + 2), 16) / 255,
  );
  const linear = rgb.map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  );
  const luminance =
    linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
  return {
    "--cue": accent,
    "--on-cue": luminance >= 0.179 ? "#000" : "#fff",
  } as CSSProperties;
}

type AccountAppearanceContextValue = AccountAppearancePreferences & {
  appearance: Appearance;
  system: Appearance;
  disabled: boolean;
  error: string;
  change: (patch: Partial<AccountAppearancePreferences>) => Promise<boolean>;
};
export const AccountAppearanceContext =
  createContext<AccountAppearanceContextValue>({
    theme: "system",
    appearance: "light",
    system: "light",
    accentColor: null,
    disabled: true,
    error: "",
    change: async () => false,
  });
export const useAccountAppearance = () => useContext(AccountAppearanceContext);
