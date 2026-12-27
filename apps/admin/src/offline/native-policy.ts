import { nativeFiles } from "../platform/files";
import type { CurrentUser } from "../access";
export const backgroundStatusKey = (id: string) =>
  "epsilon.background.last:" + id;
export function canPrepare(saved: CurrentUser, session: CurrentUser) {
  return (
    !!saved.id &&
    session.id === saved.id &&
    !session.mustChangePassword &&
    Array.isArray(session.appAccess) &&
    ["User", "Admin"].includes(session.userType)
  );
}

export async function networkType(fallback?: string) {
  if (!nativeFiles) return fallback;
  const value = await nativeFiles
    .postMessage({ action: "network", store: "prefs" })
    .catch(() => null);
  return value === "wifi" || value === "other" ? value : fallback;
}
