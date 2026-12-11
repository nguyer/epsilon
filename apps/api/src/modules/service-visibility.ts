import {
  services,
  serviceAssignments,
  serviceGroups,
  slideOperators,
  systemSettings,
  type Database,
} from "@church/database";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyRequest } from "fastify";

type Viewer = { id: string; userType?: string; appAccess?: readonly string[] };
export type ServiceView = "plans" | "performance";

export function isChartsServiceView(req: FastifyRequest) {
  const route = req.routeOptions.url;
  return (
    (route === "/api/services" || route === "/api/services/:id") &&
    (req.query as { view?: unknown }).view === "charts"
  );
}

export function visibleServices(
  viewer: Viewer,
  view: ServiceView = "performance",
) {
  if (viewer.userType === "Admin" || viewer.appAccess?.includes("plans"))
    return undefined;
  const assigned = sql<boolean>`exists (
      select 1 from ${serviceAssignments}
      join ${serviceGroups} on ${serviceAssignments.serviceGroupId} = ${serviceGroups.id}
      where ${serviceGroups.serviceId} = ${services.id}
        and ${serviceAssignments.userId} = ${viewer.id}
    )`;
  if (view === "plans") return and(eq(services.isTemplate, false), assigned);
  return sql<boolean>`(
    ${services.isTemplate} or ${assigned} or (
      exists (select 1 from ${systemSettings} where ${systemSettings.allowAllServices})
      and exists (
        select 1 from ${slideOperators}
        where ${slideOperators.id} = ${viewer.id} and ${slideOperators.showAllServices}
      )
    )
  )`;
}

export async function canSeeService(
  db: Database,
  viewer: Viewer,
  id: string,
  view?: ServiceView,
) {
  const filter = visibleServices(viewer, view);
  if (!filter) return true;
  const [result] = await db
    .select({ id: services.id })
    .from(services)
    .where(and(eq(services.id, id), filter));
  return !!result;
}
