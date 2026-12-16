import type { ServicePlan } from "@church/planning-model";
import { groupServices, localDate } from "./slides/service-groups";
/** Plans uses the same local-calendar boundary and start-time ordering as Slides. */
export function plannerServiceGroups(
  services: ServicePlan[],
  today = localDate(),
) {
  const groups = groupServices(services, today);
  return {
    upcoming: [...groups.today, ...groups.upcoming],
    past: groups.previous,
  };
}

export function adjacentPlannerServices(
  services: ServicePlan[],
  current: ServicePlan,
  includeArchived: boolean,
) {
  if (!current.serviceDate) return { previous: undefined, next: undefined };
  const visible = services.filter(
    (service) =>
      service.id !== current.id && (includeArchived || !service.archivedAt),
  );
  const { today, previous, upcoming } = groupServices(
    [...visible, current],
    current.serviceDate,
  );
  const index = today.findIndex((service) => service.id === current.id);
  return {
    previous: today[index - 1] ?? previous[0],
    next: today[index + 1] ?? upcoming[0],
  };
}
