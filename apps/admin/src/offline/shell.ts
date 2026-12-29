import { platform } from "../platform";
import { t as tr } from "../i18n";
let watchingController = false;
function prepareShellFiles() {
  reportShellFiles();
  if (navigator.onLine)
    navigator.serviceWorker.controller?.postMessage({
      type: "PREPARE_OFFLINE_SHELL",
    });
}
function reportShellFiles() {
  const files = [
    ...document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>(
      'script[type="module"][src], link[rel="stylesheet"][href]',
    ),
  ]
    .map(
      (element) =>
        new URL(
          element instanceof HTMLScriptElement ? element.src : element.href,
          location.href,
        ),
    )
    .filter(
      (url) =>
        url.origin === location.origin && url.pathname.startsWith("/assets/"),
    )
    .map((url) => url.pathname);
  if (files.length)
    navigator.serviceWorker.controller?.postMessage({
      type: "CLIENT_SHELL_FILES",
      files,
    });
}
let registration: Promise<ServiceWorkerRegistration> | undefined;
let checkedUpdateAt = 0;
export function registerOfflineShell() {
  if (
    platform.host === "desktop" ||
    !window.isSecureContext ||
    !("serviceWorker" in navigator) ||
    import.meta.env.DEV ||
    !navigator.onLine
  )
    return undefined;
  if (!watchingController) {
    watchingController = true;
    navigator.serviceWorker.addEventListener(
      "controllerchange",
      prepareShellFiles,
    );
    window.addEventListener("pageshow", prepareShellFiles);
    window.addEventListener("focus", reportShellFiles);
  }
  registration ??= navigator.serviceWorker
    .register("/sw.js", { updateViaCache: "none" })
    .catch((error) => {
      registration = undefined;
      throw error;
    });
  return registration.then((result) => {
    prepareShellFiles();
    if (
      result.active &&
      !result.installing &&
      Date.now() - checkedUpdateAt >= 30_000
    ) {
      checkedUpdateAt = Date.now();
      void result.update().catch(() => {
        // The installed worker continues serving the current cache.
      });
    }
    return result;
  });
}
export async function verifyOfflineShell() {
  if (!window.isSecureContext)
    throw new Error(
      tr(
        "Offline launch requires HTTPS. Open Epsilon using its secure address.",
      ),
    );
  if (!("serviceWorker" in navigator) || import.meta.env.DEV)
    throw new Error(
      tr(
        "Offline launch is available in the built app, not the development server.",
      ),
    );
  let active = await navigator.serviceWorker.getRegistration("/");
  if (!active?.active) {
    await registerOfflineShell();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      active = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () =>
              reject(
                new Error(
                  tr(
                    "The app is still preparing for offline use. Try again shortly.",
                  ),
                ),
              ),
            30000,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  if (!active.active) throw new Error(tr("The offline app is not ready yet."));
  const ready = await new Promise<boolean>((resolve, reject) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => {
      channel.port1.close();
      reject(
        new Error(
          tr("Could not verify the offline app. Reconnect and reopen Epsilon."),
        ),
      );
    }, 10000);
    channel.port1.onmessage = (event) => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(event.data?.ready === true);
    };
    active!.active!.postMessage({ type: "VERIFY_OFFLINE_SHELL" }, [
      channel.port2,
    ]);
  });
  if (!ready)
    throw new Error(
      tr(
        "Some app files are missing. Reconnect and reopen Epsilon before downloading.",
      ),
    );
  return { updateReady: !!active.waiting };
}
