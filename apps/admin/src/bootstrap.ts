import { loadPreferences } from "./platform/preferences";
async function start() {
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
