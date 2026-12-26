import { appStorage } from "./platform/preferences";
import { useEffect, useState } from "react";
import { api } from "./api";
import { useCurrentUser } from "./auth";
import { Modal, ModalPresence } from "./slides/Modal";
import { t } from "./i18n";
import { registerOfflineShell } from "./offline/shell";

function publicKeyBytes(key: string) {
  return Uint8Array.from(
    atob(key.replaceAll("-", "+").replaceAll("_", "/")),
    (c) => c.charCodeAt(0),
  );
}

type DeviceStatus = { enabled: boolean };
const supported = () =>
  window.isSecureContext &&
  "Notification" in window &&
  "PushManager" in window &&
  "serviceWorker" in navigator &&
  !import.meta.env.DEV;

const handledInMemory = new Set<string>();
const promptStorageKey = (userId: string) =>
  `epsilon.assignment-push-prompt.${userId}`;

function promptHandled(userId: string) {
  try {
    return (
      handledInMemory.has(userId) ||
      appStorage().getItem(promptStorageKey(userId)) === "1"
    );
  } catch {
    return handledInMemory.has(userId);
  }
}

function rememberPrompt(userId: string) {
  handledInMemory.add(userId);
  try {
    appStorage().setItem(promptStorageKey(userId), "1");
  } catch {
    // Keep the choice for the current browser session if storage is unavailable.
  }
}

export function isInstalledPwa() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function usePushNotifications(active = true) {
  const [key, setKey] = useState<string | null>();
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void (async () => {
      const { publicKey } = await api<{ publicKey: string | null }>(
        "/auth/push",
        "GET",
        undefined,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (publicKey && supported()) {
        setDenied(Notification.permission === "denied");
        const registration = await registerOfflineShell();
        const subscription = await registration?.pushManager.getSubscription();
        if (subscription && Notification.permission === "granted") {
          const status = await api<DeviceStatus>(
            "/auth/push/status",
            "POST",
            { endpoint: subscription.endpoint },
            controller.signal,
          );
          if (!controller.signal.aborted) setEnabled(status.enabled);
        }
      }
      if (!controller.signal.aborted) setKey(publicKey);
    })().catch((error: Error) => {
      if (!controller.signal.aborted) setError(error.message);
    });
    return () => controller.abort();
  }, [active]);

  async function change(next: boolean) {
    if (!key || busy) return false;
    setBusy(true);
    setError("");
    try {
      if (next) {
        const permission = await Notification.requestPermission();
        setDenied(permission === "denied");
        if (permission !== "granted") return true;
      }
      const registration = await navigator.serviceWorker.getRegistration("/");
      if (!registration?.active)
        throw new Error(
          t("Notifications are still preparing. Try again shortly."),
        );
      let subscription = await registration.pushManager.getSubscription();
      if (!next) {
        if (subscription) {
          await api("/auth/push", "DELETE", {
            endpoint: subscription.endpoint,
          });
          await subscription.unsubscribe().catch(() => false);
        }
        setEnabled(false);
        return true;
      }
      const applicationServerKey = publicKeyBytes(key);
      if (subscription) {
        const oldKey = new Uint8Array(
          subscription.options.applicationServerKey ?? new ArrayBuffer(0),
        );
        if (
          oldKey.length !== applicationServerKey.length ||
          oldKey.some((byte, index) => byte !== applicationServerKey[index])
        ) {
          await subscription.unsubscribe();
          subscription = null;
        }
      }
      subscription ??= await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey,
      });
      const { endpoint, keys } = subscription.toJSON();
      await api("/auth/push", "PUT", { endpoint, keys });
      setEnabled(true);
      return true;
    } catch (error) {
      setError((error as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  return { key, enabled, busy, denied, error, change };
}

export function HomeNotificationPrompt({ userId }: { userId: string }) {
  const [dismissed, setDismissed] = useState(() => promptHandled(userId));
  const { key, enabled, busy, denied, error, change } = usePushNotifications(
    !dismissed && supported(),
  );

  function dismiss() {
    rememberPrompt(userId);
    setDismissed(true);
  }
  useEffect(() => {
    if (enabled) rememberPrompt(userId);
  }, [enabled, userId]);

  return (
    <ModalPresence>
      {!dismissed && key && !enabled && !denied && (
        <Modal
          title={t("Enable assignment notifications")}
          busy={busy}
          close={dismiss}
        >
          <p>
            {t(
              "Get notified about new assignments and reminders on this device.",
            )}
          </p>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="modal-actions">
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={dismiss}
            >
              {t("Not now")}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                if (await change(true)) dismiss();
              }}
            >
              {t("Enable")}
            </button>
          </div>
        </Modal>
      )}
    </ModalPresence>
  );
}

export function PushNotificationSettings() {
  const user = useCurrentUser();
  const { key, enabled, busy, denied, error, change } = usePushNotifications();

  return (
    <section className="account-section">
      <h3>{t("Notifications")}</h3>
      {key === null && (
        <p>{t("Push notifications are unavailable on this server.")}</p>
      )}
      {key && !supported() && (
        <p>
          {t(
            "Use a supported browser over HTTPS. On iPhone or iPad, open Epsilon from your Home Screen.",
          )}
        </p>
      )}
      {key && supported() && (
        <>
          <label>
            {t("Assignment notifications on this device")}
            <input
              type="checkbox"
              role="switch"
              checked={enabled && !denied}
              disabled={busy || denied}
              onChange={async (event) => {
                if ((await change(event.currentTarget.checked)) && user)
                  rememberPrompt(user.id);
              }}
            />
          </label>
          {denied && (
            <p>
              {t(
                "Allow notifications in your device or browser settings to receive assignments.",
              )}
            </p>
          )}
        </>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
