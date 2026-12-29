import { restartKey } from "../slides/session-restart";
import { t as tr } from "../i18n";
import { canAccess, type CurrentUser } from "../access";
export const offlineAccountKey = "epsilon.offline.account.v1";
export function rememberAccount(
  storage: Pick<Storage, "getItem" | "setItem">,
  user: CurrentUser,
) {
  const previous = user.photoVersion ? readOfflineAccount(storage) : null;
  const photoThumbnail =
    previous?.id === user.id && previous.photoVersion === user.photoVersion
      ? previous.photoThumbnail
      : undefined;
  // Never persist a session token or password as an offline credential.
  storage.setItem(
    offlineAccountKey,
    JSON.stringify({
      churchName: user.churchName,
      language: user.language,
      defaultLanguage: user.defaultLanguage,
      id: user.id,
      name: user.name,
      firstName: user.firstName,
      lastName: user.lastName,
      photoVersion: user.photoVersion,
      photoThumbnail,
      userType: user.userType,
      appAccess: user.appAccess,
    }),
  );
  return photoThumbnail;
}
export function rememberThumbnail(
  storage: Pick<Storage, "getItem" | "setItem">,
  id: string,
  version: string,
  thumbnail: string,
) {
  // A fetch may finish after a photo change, account switch or sign-out.
  const account = readOfflineAccount(storage);
  if (account?.id !== id || account.photoVersion !== version) return;
  storage.setItem(
    offlineAccountKey,
    JSON.stringify({ ...account, photoThumbnail: thumbnail }),
  );
}
export function readOfflineAccount(
  storage: Pick<Storage, "getItem">,
): CurrentUser | null {
  try {
    const u = JSON.parse(storage.getItem(offlineAccountKey) ?? "null");
    if (
      !u ||
      typeof u.id !== "string" ||
      typeof u.name !== "string" ||
      !["User", "Admin"].includes(u.userType) ||
      !Array.isArray(u.appAccess) ||
      !u.appAccess.every((app: unknown) => typeof app === "string")
    )
      return null;
    return {
      churchName: typeof u.churchName === "string" ? u.churchName : undefined,
      language: u.language === "en" || u.language === "es" ? u.language : null,
      defaultLanguage: u.defaultLanguage === "es" ? "es" : "en",
      id: u.id,
      name: u.name,
      firstName: typeof u.firstName === "string" ? u.firstName : undefined,
      lastName: typeof u.lastName === "string" ? u.lastName : undefined,
      photoVersion:
        typeof u.photoVersion === "string" ? u.photoVersion : undefined,
      photoThumbnail:
        u.photoVersion &&
        typeof u.photoThumbnail === "string" &&
        u.photoThumbnail.startsWith("data:image/jpeg;base64,")
          ? u.photoThumbnail
          : undefined,
      userType: u.userType,
      appAccess: u.appAccess,
    };
  } catch {
    return null;
  }
}
export function forgetAccount(storage: Pick<Storage, "removeItem">) {
  storage.removeItem(offlineAccountKey);
  storage.removeItem(restartKey);
}
export const offlineSessionEvent = "epsilon-offline-session";
export function reportOffline() {
  window.dispatchEvent(new Event(offlineSessionEvent));
}
export function isConnectionError(error: unknown) {
  return (
    error instanceof TypeError ||
    (error instanceof DOMException &&
      ["AbortError", "TimeoutError"].includes(error.name))
  );
}

export const pendingLogoutKey = "epsilon.offline.logoutPending";

export const reconnectEvent = "epsilon-reconnect";
export function requestReconnect() {
  window.dispatchEvent(new Event(reconnectEvent));
}

export function verifyOfflineAccount(
  storage: Pick<Storage, "getItem">,
  user: string,
) {
  const account = readOfflineAccount(storage);
  if (account?.id !== user || !canAccess(account, "charts"))
    throw new Error(
      tr(
        "Offline account access is not saved. Allow website storage and sign in again before downloading.",
      ),
    );
}
