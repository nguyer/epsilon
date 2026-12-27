import { nativeFiles } from "./platform/files";
import { loadPreferences } from "./platform/preferences";
async function start() {
  if (nativeFiles && location.hash === "#epsilon-background-v1") {
    // The background bridge is present only in an OS-scheduled web view.
    // A hash in a regular browser or visible native window grants nothing.
    const host = nativeFiles;
    const mode = await host
      .postMessage({ action: "background", store: "prefs" })
      .catch(() => null);
    if (mode === "wifi" || mode === "other") {
      let ok = false;
      try {
        await loadPreferences();
        const { runBackground } = await import("./offline/background");
        ok = await runBackground();
      } catch {
        // Leave the durable queue intact for the next run.
      } finally {
        void host
          .postMessage({
            action: "finish",
            store: "prefs",
            data: ok ? "ok" : "retry",
          })
          .catch(() => {});
      }
      return;
    }
  }
  try {
    await loadPreferences();
  } catch {
    // No offline identity can be trusted after a failed profile read.
    const root = document.getElementById("root");
    if (root) {
      const { translate } = await import("@church/i18n");
      const retry = document.createElement("button");
      retry.textContent = translate(
        navigator.language.startsWith("es") ? "es" : "en",
        "Retry",
      );
      retry.onclick = () => location.reload();
      root.replaceChildren(retry);
    }
    return;
  }
  await import("./main");
}
void start();
