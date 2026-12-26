import { useSyncExternalStore } from "react";
import { z } from "zod";
import { appStorage } from "../platform/preferences";
import { useCurrentUser, canAccess } from "../auth";
import { chartsTracksKey, useBrowserBoolean } from "../browser-setting";

const options = z.object({
  separateRoutes: z.boolean().default(false),
  stop: z.boolean().default(false),
  fade: z.boolean().default(false),
  pad: z.boolean().default(true),
  seconds: z.number().min(0).max(60).default(8),
  eased: z.boolean().default(true),
});
type Options = z.infer<typeof options>;
const key = (user: string) => "epsilon.audio.options:" + user;
const event = "epsilon-audio-options";
function read(user: string) {
  try {
    return appStorage().getItem(key(user)) ?? "{}";
  } catch {
    return "{}";
  }
}
function parse(raw: string) {
  try {
    return options.parse(JSON.parse(raw));
  } catch {
    return options.parse({});
  }
}
export function audioOptions(user: string) {
  return parse(read(user));
}
function subscribe(refresh: () => void) {
  window.addEventListener(event, refresh);
  window.addEventListener("storage", refresh);
  return () => {
    window.removeEventListener(event, refresh);
    window.removeEventListener("storage", refresh);
  };
}
export function useAudioOptions() {
  const user = useCurrentUser();
  const id = user?.id ?? "";
  const [enabled, setEnabled] = useBrowserBoolean(chartsTracksKey, true);
  const raw = useSyncExternalStore(
    subscribe,
    () => read(id),
    () => "{}",
  );
  const sharedApp = canAccess(user, "charts")
    ? ("charts" as const)
    : ("slides" as const);
  const settings = parse(raw);
  return {
    ...settings,
    canSplit: canAccess(user, "charts") && canAccess(user, "slides"),
    slidesRoutes: settings.separateRoutes ? ("slides" as const) : sharedApp,
    enabled,
    setEnabled,
    sharedApp,
    change(patch: Partial<Options>) {
      appStorage().setItem(
        key(id),
        JSON.stringify(options.parse({ ...audioOptions(id), ...patch })),
      );
      window.dispatchEvent(new Event(event));
    },
  };
}
