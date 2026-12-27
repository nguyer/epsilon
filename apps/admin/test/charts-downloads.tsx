// Development-only fixture: all API calls are mocked; no real account or service is changed.
// Open the sidebar, choose First service, then repeatedly go back and alternate services.
// The DOM must always contain exactly one .offline-service-action for the current service.
import React from "react";
import { createRoot } from "react-dom/client";
import { PlanSync } from "../src/offline/PlanSync";
import { AuthGate } from "../src/auth";
import { MusicianView } from "../src/musician/MusicianView";
import { localDate } from "../src/slides/service-groups";
import "../src/style.css";
import "../src/platform.css";
const user = {
  id: "99999999-9999-4999-8999-999999999999",
  name: "charts-fixture",
  userType: "User",
  appAccess: ["charts"],
  language: "en",
  defaultLanguage: "en",
  token: "fixture-only-not-a-real-session",
};
const plans = [1, 2].map((n) => ({
  id: `11111111-1111-4111-8111-${String(n).padStart(12, "0")}`,
  title: n === 1 ? "First service" : "Second service",
  serviceDate: localDate(),
  startTime: n === 1 ? "09:00" : "11:00",
  isTemplate: false,
  serviceTypeId: null,
  archivedAt: null,
  location: "",
  notes: "",
  revision: 1,
  items: [],
}));
history.replaceState(null, "", "/charts");
// Keep test account/cache metadata isolated from any previous development session.
const saved = new Map<string, string | null>();
for (const key of [
  "epsilon.offline.account.v1",
  "epsilon.offline.logoutPending",
  "epsilon.language",
  "church.charts.tracksEnabled",
  "church.charts.keepAwake",
])
  saved.set(key, localStorage.getItem(key));
const oldSession = sessionStorage.getItem("church.slides.session");
localStorage.removeItem("epsilon.offline.logoutPending");
localStorage.setItem("church.charts.tracksEnabled", "true");
localStorage.setItem("church.charts.keepAwake", "false");
window.addEventListener("pagehide", () => {
  for (const [key, value] of saved)
    value === null
      ? localStorage.removeItem(key)
      : localStorage.setItem(key, value);
  oldSession === null
    ? sessionStorage.removeItem("church.slides.session")
    : sessionStorage.setItem("church.slides.session", oldSession);
});
window.fetch = async (input) => {
  const url = String(input);
  if (url === "/api/auth/me") return Response.json(user);
  if (url === "/api/services") return Response.json(plans);
  if (url === "/api/service-types")
    return Response.json({ types: [], themes: [] });
  if (url.startsWith("/api/chart-preferences/services/"))
    return Response.json({});
  const plan = plans.find((p) => url === "/api/services/" + p.id);
  if (plan) return Response.json(plan);
  throw new Error("Fixture blocked unexpected request: " + url);
};
createRoot(document.getElementById("root")!).render(
  <AuthGate>
    <PlanSync chartsOpen>
      <MusicianView exit={() => {}} />
    </PlanSync>
  </AuthGate>,
);
