import { Preparation } from "../src/offline/Preparation";
// Development-only memory fixture; no requests reach the real API.
import React from "react";
import { createRoot } from "react-dom/client";
import { AuthGate } from "../src/auth";
import { LanguageSettings } from "../src/LanguageSettings";
import { Home } from "../src/Home";
import { useFixtureRoute } from "./workspace-route-fixture";
import { People } from "../src/People";
import { offlineAccountKey, pendingLogoutKey } from "../src/offline/account";
import "../src/style.css";
import "../src/platform.css";
const people = new URLSearchParams(location.search).has("people");
const home = new URLSearchParams(location.search).has("home");
const keys = [offlineAccountKey, pendingLogoutKey, "church.language"];
const saved = keys.map((key) => [key, localStorage.getItem(key)] as const),
  session = sessionStorage.getItem("church.slides.session");
window.addEventListener(
  "pagehide",
  () => {
    for (const [key, value] of saved)
      value === null
        ? localStorage.removeItem(key)
        : localStorage.setItem(key, value);
    session === null
      ? sessionStorage.removeItem("church.slides.session")
      : sessionStorage.setItem("church.slides.session", session);
  },
  { once: true },
);
localStorage.removeItem(pendingLogoutKey);
history.replaceState(null, "", home ? "/" : people ? "/people" : "/account");
let profile = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "jamie",
  firstName: "Jamie",
  lastName: "Smith",
  photoVersion: null,
};
window.fetch = async (input, init) => {
  const path = new URL(String(input), location.origin).pathname,
    method = init?.method ?? "GET",
    body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
  if (path === "/api/services") return Response.json([]);
  if (path === "/api/auth/me")
    return Response.json({
      ...profile,
      userType: people || home ? "Admin" : "User",
      appAccess: ["charts", "people"],
      language: null,
      defaultLanguage: "en",
      token: "memory-fixture",
    });
  if (path === "/api/auth/assignments")
    return Response.json([
      {
        id: "assignment-1",
        revision: 1,
        status: "Unconfirmed",
        serviceId: "service-1",
        serviceTitle: "Sunday Morning Worship",
        serviceDate: "2099-06-01",
        startTime: "10:00",
        location: "Main auditorium",
        groupName: "Band",
        roleName: "Piano",
        endsAt: "2099-06-01T12:00:00Z",
      },
    ]);
  if (path === "/api/auth/profile" && method === "GET")
    return Response.json(profile);
  if (path === "/api/auth/profile" && method === "PUT") {
    profile = { ...profile, ...body };
    return Response.json(profile);
  }
  if (path === "/api/auth/language")
    return Response.json({ language: null, defaultLanguage: "en" });
  if (path === "/api/people" && method === "GET")
    return Response.json({
      users: [
        { ...profile, userType: "User", enabled: true, appAccess: ["charts"] },
        {
          ...profile,
          id: "22222222-2222-4222-8222-222222222222",
          name: "taylor",
          firstName: "Taylor",
          lastName: "Jones",
          userType: "User",
          enabled: true,
          appAccess: ["slides"],
        },
      ],
      groups: [],
      roles: [],
      members: [],
    });
  throw new Error("Fixture blocked request: " + method + " " + path);
};
function PeopleFixture() {
  return <People route={useFixtureRoute("/people")} />;
}
createRoot(document.getElementById("root")!).render(
  <AuthGate>
    <Preparation>
      {home ? (
        <Home />
      ) : people ? (
        <PeopleFixture />
      ) : (
        <LanguageSettings system={false} />
      )}
    </Preparation>
  </AuthGate>,
);
