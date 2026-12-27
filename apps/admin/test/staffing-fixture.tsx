import { Preparation } from "../src/offline/Preparation";
import { AuthGate } from "../src/auth";
// Development-only memory fixture. No requests reach the application server.
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { useFixtureRoute } from "./workspace-route-fixture";
import { ServicePlanner } from "../src/ServicePlanner";
import { ServiceStaffing } from "../src/ServiceStaffing";
import { MyAssignments } from "../src/MyAssignments";
import {
  staffingStatus,
  type ServiceDetail,
  type StaffingDetail,
} from "@church/planning-model";
import "../src/style.css";
import "../src/platform.css";
const plannerView = new URLSearchParams(location.search).has("planner");
const templateView = new URLSearchParams(location.search).has("template");
if (plannerView) history.replaceState(null, "", "/plans");
const user = {
  id: "person-1",
  name: "jamie",
  firstName: "Jamie",
  lastName: "Smith",
};
let staffing: StaffingDetail = {
  revision: 1,
  groups: [{ id: "service-band", groupId: "band", name: "Band" }],
  slots: [
    {
      id: "slot-1",
      serviceGroupId: "service-band",
      roleId: "singer",

      userId: user.id,
      status: "Unconfirmed",
      revision: 1,
    },
    {
      id: "slot-2",
      serviceGroupId: "service-band",
      roleId: "guitar",

      userId: null,
      status: "Unconfirmed",
      revision: 1,
    },
  ],
};
const directory = {
  groups: [
    { id: "band", name: "Band" },
    { id: "welcome", name: "Welcome Team" },
  ],
  roles: [
    { id: "singer", groupId: "band", name: "Lead Singer" },
    { id: "guitar", groupId: "band", name: "Acoustic Guitar" },
  ],
  members: [
    { userId: user.id, groupId: "band", roleIds: ["singer", "guitar"] },
  ],
  users: [user],
};
const plan: ServiceDetail = {
  id: "11111111-1111-4111-8111-111111111111",
  title: "Sunday Morning Worship",
  isTemplate: templateView,
  serviceDate: "2099-06-01",
  startTime: "10:00",
  location: "Main auditorium",
  notes: "",
  revision: 1,
  archivedAt: null,
  updatedAt: "2099-01-01T00:00:00Z",
  items: [],
};
const mine = () =>
  staffing.slots
    .filter((s) => !templateView && s.userId === user.id)
    .map((s) => ({
      ...s,
      serviceId: plan.id,
      serviceTitle: plan.title,
      serviceDate: plan.serviceDate,
      startTime: plan.startTime,
      location: plan.location,
      groupName: "Band",
      roleName: directory.roles.find((r) => r.id === s.roleId)?.name,
      endsAt: "2099-06-01T12:00:00Z",
    }));
window.fetch = async (input, init) => {
  const path = new URL(String(input), location.origin).pathname;
  const method = init?.method ?? "GET";
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
  const second = {
    ...plan,
    id: "22222222-2222-4222-8222-222222222222",
    title: "Evening Worship",
  };
  const current = (p: ServiceDetail) => ({
    ...p,
    revision: staffing.revision,
    staffingStatus: staffingStatus(staffing.slots),
  });
  if (path === "/api/auth/me")
    return Response.json({
      ...user,
      token: "fixture",
      userType: "User",
      appAccess: ["plans"],
    });
  if (path === "/api/services")
    return Response.json([current(plan), current(second)]);
  if (path === "/api/songs") return Response.json([]);
  if (path === "/api/service-types") return Response.json({ types: [] });
  if (path === `/api/services/${plan.id}`) return Response.json(current(plan));
  if (path === `/api/services/${second.id}`)
    return Response.json(current(second));
  if (path === `/api/services/${second.id}/staffing`)
    return Response.json(staffing);
  if (path.endsWith("/staffing/slots") && method === "POST") {
    staffing.slots.push({
      id: "slot-" + (staffing.slots.length + 1),
      serviceGroupId: "service-" + body.groupId,
      roleId: body.roleId,
      userId: null,
      status: "Unconfirmed",
      revision: 1,
    });
    staffing.revision++;
    return Response.json(staffing);
  }
  if (path === "/api/scheduling/directory") return Response.json(directory);
  if (path === "/api/auth/assignments") return Response.json(mine());
  if (path.startsWith("/api/auth/assignments/") && method === "PUT") {
    const slot = staffing.slots.find((s) => s.id === path.split("/").at(-1))!;
    slot.status = body.status;
    slot.revision++;
    staffing.revision++;
    return Response.json(mine());
  }
  if (path === `/api/services/${plan.id}/staffing`)
    return Response.json(staffing);
  if (path.endsWith("/staffing/groups") && method === "PUT") {
    staffing.groups = directory.groups
      .filter((g) => body.groupIds.includes(g.id))
      .map((g) => ({ id: "service-" + g.id, groupId: g.id, name: g.name }));
    staffing.slots = staffing.slots.filter((s) =>
      staffing.groups.some((g) => g.id === s.serviceGroupId),
    );
    staffing.revision++;
    return Response.json(staffing);
  }
  if (path.includes("/staffing/slots/") && method === "PUT") {
    const slot = staffing.slots.find((s) => s.id === path.split("/").at(-1))!;
    slot.userId = body.userId;
    slot.status = "Unconfirmed";
    slot.revision++;
    staffing.revision++;
    return Response.json(staffing);
  }
  throw new Error("Fixture blocked request: " + method + " " + path);
};
function Fixture() {
  const [revision, setRevision] = useState(1);
  const route = useFixtureRoute("/plans/services/" + plan.id);
  if (plannerView)
    return (
      <div className="platform-app" data-appearance="light">
        <ServicePlanner
          canEdit
          readOnlyConnection={false}
          route={route}
          openSong={() => {}}
        />
      </div>
    );
  return (
    <div
      className="platform-app"
      data-appearance="light"
      style={{ minHeight: "100vh" }}
    >
      <main
        style={{
          display: "block",
          maxWidth: 1100,
          padding: 24,
          margin: "auto",
          width: "100%",
        }}
      >
        <h2>{plan.title}</h2>
        <ServiceStaffing
          account="fixture"
          accept={() => {}}
          plan={{
            ...plan,
            revision,
            staffingStatus: staffingStatus(staffing.slots),
          }}
          readOnly={false}
          changed={async () => setRevision(staffing.revision)}
        />
        <MyAssignments />
      </main>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  <AuthGate>
    <Preparation>
      <Fixture />
    </Preparation>
  </AuthGate>,
);
