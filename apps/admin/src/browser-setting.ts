import { appStorage } from "./platform/preferences";
import { useCallback, useEffect, useState } from "react";
const eventName = "epsilon-browser-setting";
export const chartsLightModeKey = "church.charts.lightMode";
export const chartsLyricsOnlyKey = "church.charts.lyricsOnly";
export const chartsTracksKey = "church.charts.tracksEnabled";
export function readBooleanSetting(
  storage: Pick<Storage, "getItem">,
  key: string,
  fallback: boolean,
) {
  try {
    const value = storage.getItem(key);
    return value === "true" ? true : value === "false" ? false : fallback;
  } catch {
    return fallback;
  }
}
export function useBrowserBoolean(key: string, fallback: boolean) {
  const [value, setValue] = useState(() => {
    try {
      return readBooleanSetting(appStorage(), key, fallback);
    } catch {
      return fallback;
    }
  });
  useEffect(() => {
    const changed = (event: Event) => {
      const detail = (event as CustomEvent<{ key: string; value: boolean }>)
        .detail;
      if (detail.key === key) setValue(detail.value);
    };
    const stored = (event: StorageEvent) => {
      if (event.key === key || event.key === null) {
        try {
          setValue(readBooleanSetting(appStorage(), key, fallback));
        } catch {
          setValue(fallback);
        }
      }
    };
    window.addEventListener(eventName, changed);
    window.addEventListener("storage", stored);
    return () => {
      window.removeEventListener(eventName, changed);
      window.removeEventListener("storage", stored);
    };
  }, [key, fallback]);
  const change = useCallback(
    (next: boolean) => {
      setValue(next);
      try {
        appStorage().setItem(key, String(next));
      } catch {}
      window.dispatchEvent(
        new CustomEvent(eventName, { detail: { key, value: next } }),
      );
    },
    [key],
  );
  return [value, change] as const;
}
