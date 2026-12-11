// Development-only fixture; never calls the real API or changes service data.
import React from "react";
import { createRoot } from "react-dom/client";
import { useFixtureRoute } from "./workspace-route-fixture";
import { ServicePlanner } from "../src/ServicePlanner";
import { SidebarProvider } from "../src/Sidebar";
import { setLanguage } from "../src/i18n";
import { localDate } from "../src/slides/service-groups";
import "../src/style.css";
import "../src/platform.css";
const date = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return localDate(d);
};
const plan = (
  n: number,
  title: string,
  days: number,
  time: string | null = null,
) => ({
  id: `11111111-1111-4111-8111-${String(n).padStart(12, "0")}`,
  title,
  serviceDate: date(days),
  startTime: time,
  isTemplate: false,
  serviceTypeId: null,
  archivedAt: null,
  location: "",
  notes: "",
  revision: 1,
  items: [],
});
const plans = [
  plan(1, "Far future service", 14),
  plan(2, "Oldest past service", -14),
  plan(3, "Evening service", 0, "18:00"),
  plan(4, "Recent past service", -1),
  plan(5, "Next service", 1),
  plan(6, "Morning service", 0, "09:00"),
];
window.fetch = async (input) => {
  const url = String(input);
  if (url.startsWith("/api/services?")) return Response.json(plans);
  if (url === "/api/songs") return Response.json([]);
  if (url === "/api/service-types")
    return Response.json({ types: [], themes: [] });
  const p = plans.find((p) => url === "/api/services/" + p.id);
  if (p) return Response.json(p);
  throw new Error("Fixture blocked unexpected request: " + url);
};
setLanguage("en");
function Fixture() {
  const route = useFixtureRoute("/plans/services/" + plans[5].id);
  return (
    <ServicePlanner
      canEdit
      readOnlyConnection={false}
      route={route}
      openSong={() => {}}
    />
  );
}
createRoot(document.getElementById("root")!).render(
  <SidebarProvider>
    <div className="platform-app" data-appearance="light">
      <header>
        <h1>Plans field sizing test</h1>
      </header>
      <Fixture />
    </div>
  </SidebarProvider>,
);
