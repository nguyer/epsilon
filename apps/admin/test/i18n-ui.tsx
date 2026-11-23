// Development-only fixture: real controls against an in-memory account settings API.
// This page is not included in the production build and cannot change real accounts.
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { LanguageBoundary, setLanguage, t } from "../src/i18n";
import { LanguageSettings } from "../src/LanguageSettings";
import { ItemForm } from "../src/ServiceItemForm";
import { SidebarProvider } from "../src/Sidebar";
import { markThemeControls } from "../src/slides/theme-controls";
import { NumericSlider } from "../src/slides/NumericSlider";
import "../src/style.css";
import "../src/platform.css";
let preference: "en" | "es" | null = null;
window.fetch = async (input, init) => {
  const path = String(input);
  if (path === "/api/auth/language") {
    if (init?.body) preference = JSON.parse(String(init.body)).language;
    return new Response(
      JSON.stringify({ language: preference, defaultLanguage: "en" }),
      { headers: { "Content-Type": "application/json" } },
    );
  }
  throw new Error("This fixture cannot call the real server: " + path);
};
setLanguage(null, "en");
function Fixture() {
  const [reset, setReset] = useState("");
  return (
    <>
      <LanguageSettings system={false} />
      <section className="content">
        <h2>{t("Add service item")}</h2>
        <ItemForm busy={false} songs={[]} save={async () => true} />
        <h2>{t("Formatting")}</h2>
        {markThemeControls(
          <>
            <label>
              {t("Text color")}
              <input type="color" defaultValue="#ffffff" />
            </label>
            <NumericSlider
              label={t("Line height")}
              value={1.1}
              min={0.8}
              max={2}
              step={0.01}
              change={() => {}}
            />
          </>,
          { foreground: "#ffffff", lineHeight: 1.1 },
          setReset,
        )}
        <output>{reset}</output>
      </section>
    </>
  );
}
createRoot(document.getElementById("root")!).render(
  <SidebarProvider>
    <div className="platform-app" data-appearance="light">
      <LanguageBoundary>{() => <Fixture />}</LanguageBoundary>
    </div>
  </SidebarProvider>,
);
