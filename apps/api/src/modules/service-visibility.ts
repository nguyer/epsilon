import {
  services,
  serviceAssignments,
  serviceGroups,
  slideOperators,
  systemSettings,
  type Database,
} from "@church/database";
import { and, eq, sql } from "drizzle-orm";

type Viewer = { id: string; userType?: string };

export function visibleServices(viewer: Viewer) {
  if (viewer.userType === "Admin") return undefined;
  return sql<boolean>`(
    ${services.isTemplate} or exists (
      select 1 from ${serviceAssignments}
      join ${serviceGroups} on ${serviceAssignments.serviceGroupId} = ${serviceGroups.id}
      where ${serviceGroups.serviceId} = ${services.id}
        and ${serviceAssignments.userId} = ${viewer.id}
    ) or (
      exists (select 1 from ${systemSettings} where ${systemSettings.allowAllServices})
      and exists (
        select 1 from ${slideOperators}
        where ${slideOperators.id} = ${viewer.id} and ${slideOperators.showAllServices}
      )
    )
  )`;
}

export async function canSeeService(db: Database, viewer: Viewer, id: string) {
  const filter = visibleServices(viewer);
  if (!filter) return true;
  const [result] = await db
    .select({ id: services.id })
    .from(services)
    .where(and(eq(services.id, id), filter));
  return !!result;
}
