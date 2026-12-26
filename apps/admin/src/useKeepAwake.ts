import { appStorage } from "./platform/preferences";
import { t as tr } from "./i18n";
import { useEffect, useState } from "react";
import {
  holdScreenAwake,
  readKeepAwake,
  type WakeState,
} from "./screen-wake-lock";
export function useKeepAwake(app: "charts" | "slides", active = true) {
  const key = `church.${app}.keepAwake`;
  const [enabled, setEnabled] = useState(() => {
    try {
      return readKeepAwake(appStorage(), key);
    } catch {
      return true;
    }
  });
  const [state, setState] = useState<WakeState | "insecure" | "unsupported">(
    "idle",
  );
  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.key === key || event.key === null) {
        try {
          setEnabled(readKeepAwake(appStorage(), key));
        } catch {}
      }
    };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, [key]);
  useEffect(() => {
    if (!enabled || !active) {
      setState("idle");
      return;
    }
    if (!window.isSecureContext) {
      setState("insecure");
      return;
    }
    if (!navigator.wakeLock?.request) {
      setState("unsupported");
      return;
    }
    return holdScreenAwake(
      {
        visible: () => document.visibilityState === "visible",
        request: () => navigator.wakeLock.request("screen"),
        subscribe: (resume) => {
          document.addEventListener("visibilitychange", resume);
          window.addEventListener("focus", resume);
          document.addEventListener("pointerdown", resume);
          document.addEventListener("keydown", resume);
          return () => {
            document.removeEventListener("visibilitychange", resume);
            window.removeEventListener("focus", resume);
            document.removeEventListener("pointerdown", resume);
            document.removeEventListener("keydown", resume);
          };
        },
      },
      setState,
    );
  }, [enabled, active]);
  return {
    enabled,
    change(value: boolean) {
      setEnabled(value);
      try {
        appStorage().setItem(key, String(value));
      } catch {}
    },
    message: !enabled
      ? ""
      : state === "insecure"
        ? tr("Requires HTTPS to keep the screen awake.")
        : state === "unsupported"
          ? tr("Keeping the screen awake is not supported by this browser.")
          : state === "denied"
            ? tr("Your device declined the request to keep the screen awake.")
            : "",
  };
}
export type KeepAwakeSetting = ReturnType<typeof useKeepAwake>;
